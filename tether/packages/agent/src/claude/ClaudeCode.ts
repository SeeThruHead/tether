import { Array, Clock, Context, Effect, FileSystem, Layer, Option, Result, Schema, Stream, String } from "effect"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { AgentError, type OutOfTokens, outOfTokens } from "../Agent.ts"
import { Answer } from "../Answer.ts"
import { Mirror } from "../Mirror.ts"
import { answerOf, argv, type ClaudeSession, eventOf, sessionOf, sessionPath } from "./Claude.ts"

export type Exec = { readonly exitCode: number; readonly stdout: string; readonly stderr: string }

export type BoxAccess = {
  readonly id: string
  readonly attach: (command: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, AgentError>
  readonly exec: (command: string) => Effect.Effect<Exec, AgentError>
  readonly upload: (path: string, content: Uint8Array) => Effect.Effect<void, AgentError>
  readonly download: (path: string) => Effect.Effect<Uint8Array | null, AgentError>
}

export type Ask = {
  readonly key: string
  readonly conversation: string
  readonly box: BoxAccess
  readonly model: string
  readonly instructions: string
  readonly prompt: string
  readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
}

export const staging = "/home/box/.tether-session"

export const workDirectory = "/work"

const AnswerJson = Schema.fromJsonString(Answer)

const failed = (detail: string): AgentError | OutOfTokens =>
  Option.getOrElse(outOfTokens(detail), () => new AgentError({ detail }))

const lastLine = (text: string): string => Option.getOrElse(Array.last(String.split("\n")(String.trim(text))), () => "")

const withStderr = (detail: string, stderr: string): string =>
  String.isEmpty(String.trim(stderr)) ? detail : `${detail}: ${lastLine(stderr)}`

const local = (detail: string) =>
  Effect.mapError((error: { readonly message: string }) => new AgentError({ detail: `${detail}: ${error.message}` }))

export class ClaudeCode extends Context.Service<
  ClaudeCode,
  { ask(input: Ask): Effect.Effect<Answer, AgentError | OutOfTokens> }
>()("tether/agent/ClaudeCode") {
  static readonly layer = (options: { readonly directory: string }) =>
    Layer.effect(
      ClaudeCode,
      Effect.gen(function* () {
        const mirror = yield* Mirror
        const fs = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const digest = yield* Digest.Digest

        const recordPath = Effect.fnUntraced(function* (directory: string, key: string) {
          const hashed = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(key))
          return `${directory}/answers/${hashed}.json`
        })

        const recorded = Effect.fnUntraced(function* (path: string) {
          if (!(yield* fs.exists(path).pipe(local("look for an earlier answer")))) return Option.none<Answer>()
          const text = yield* fs.readFileString(path).pipe(local("read an earlier answer"))
          const answer = yield* Schema.decodeEffect(AnswerJson)(text).pipe(local("read an earlier answer"))
          return Option.some(answer)
        })

        const record = Effect.fnUntraced(function* (path: string, answer: Answer) {
          const text = yield* Schema.encodeEffect(AnswerJson)(answer).pipe(local("write the answer"))
          yield* fs.writeFileString(path, text).pipe(local("write the answer"))
        })

        const putBack = Effect.fnUntraced(function* (box: BoxAccess, session: ClaudeSession, kept: string) {
          const content = yield* fs.readFile(kept).pipe(local("read the kept session"))
          yield* box.upload(staging, content)
          const target = sessionPath(session)
          const placed = yield* box.exec(
            `mkdir -p "$(dirname '${target}')" && cp '${staging}' '${target}' && rm -f '${staging}'`
          )
          if (placed.exitCode !== 0)
            return yield* new AgentError({ detail: `put the session back in the box: ${String.trim(placed.stderr)}` })
        })

        const restore = Effect.fnUntraced(function* (box: BoxAccess, session: ClaudeSession, kept: string) {
          const inBox = yield* box.download(sessionPath(session))
          if (inBox !== null) return true
          if (!(yield* fs.exists(kept).pipe(local("look for the kept session")))) return false
          yield* putBack(box, session, kept)
          return true
        })

        const keep = Effect.fnUntraced(function* (box: BoxAccess, session: ClaudeSession, kept: string) {
          const content = yield* box.download(sessionPath(session))
          if (content === null) return
          yield* fs.writeFile(kept, content).pipe(local("keep the session"))
        })

        const run = Effect.fnUntraced(function* (command: ReadonlyArray<string>, prompt: string) {
          const [program = "claude", ...rest] = command
          const handle = yield* spawner.spawn(
            ChildProcess.make(program, rest, { stdin: Stream.make(new TextEncoder().encode(prompt)) })
          )
          const [events, stderr] = yield* Effect.all(
            [
              handle.stdout.pipe(
                Stream.decodeText(),
                Stream.splitLines,
                Stream.filterMap((line) => Result.fromOption(eventOf(line), () => line)),
                Stream.runCollect
              ),
              handle.stderr.pipe(Stream.decodeText(), Stream.mkString)
            ],
            { concurrency: 2 }
          )
          yield* handle.exitCode
          return { events, stderr }
        }, Effect.scoped)

        const ask = Effect.fn("ClaudeCode.ask")(function* (input: Ask) {
          const directory = `${options.directory}/${input.conversation}`
          yield* fs
            .makeDirectory(`${directory}/answers`, { recursive: true })
            .pipe(local("make the conversation directory"))
          yield* mirror
            .restore(directory, input.conversation)
            .pipe(Effect.catch((error) => Effect.logWarning(error.message)))
          const answerPath = yield* recordPath(directory, input.key)
          const earlier = yield* recorded(answerPath)
          if (Option.isSome(earlier)) return earlier.value

          const session = yield* Effect.provideService(sessionOf(input.conversation), Digest.Digest, digest)
          const kept = `${directory}/claude-session.jsonl`
          yield* Effect.annotateCurrentSpan({
            "agent.model": input.model,
            "agent.box": input.box.id,
            "agent.harness": "claude"
          })
          const resume = yield* restore(input.box, session, kept)
          const command = yield* input.box.attach([
            "env",
            "-C",
            workDirectory,
            ...argv({
              session,
              resume,
              model: input.model,
              instructions: input.instructions,
              decision: input.decision
            })
          ])
          const startedAt = yield* Clock.currentTimeMillis
          const output = yield* run(command, input.prompt).pipe(
            local("run Claude Code"),
            Effect.ensuring(
              keep(input.box, session, kept).pipe(
                Effect.andThen(mirror.save(directory, input.conversation)),
                Effect.catch((error) => Effect.logWarning(error.message))
              )
            )
          )
          const answer = yield* Result.match(answerOf(input.prompt, output.events, startedAt), {
            onFailure: (error) =>
              Effect.fail(
                error._tag === "Unfinished"
                  ? new AgentError({ detail: withStderr(error.message, output.stderr) })
                  : failed(error.detail)
              ),
            onSuccess: Effect.succeed
          })
          yield* record(answerPath, answer)
          yield* Effect.annotateCurrentSpan({
            "agent.turns": answer.turns,
            "agent.tool_calls": answer.tools.length,
            "agent.tokens.input": answer.tokens.input,
            "agent.tokens.output": answer.tokens.output,
            "agent.tokens.cached": answer.tokens.cached,
            "agent.cost_usd": answer.cost
          })

          return answer
        })

        return ClaudeCode.of({ ask })
      })
    )
}
