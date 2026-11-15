import {
  Array,
  Clock,
  Context,
  Effect,
  Exit,
  FileSystem,
  HashMap,
  Layer,
  Option,
  RcMap,
  Ref,
  Result,
  Schema,
  Semaphore,
  Stream,
  String,
  type Tracer
} from "effect"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { AgentError, type OutOfTokens, outOfTokens } from "../Errors.ts"
import { Answer } from "../Answer.ts"
import { Mirror } from "../Mirror.ts"
import { answerOf, argv, type ClaudeSession, type Event, eventOf, sessionOf, sessionPath } from "./Claude.ts"
import * as Trace from "./Trace.ts"

export type Exec = { readonly exitCode: number; readonly stdout: string; readonly stderr: string }

export type BoxAccess = {
  readonly id: string
  readonly attach: (command: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<string>, AgentError>
  readonly exec: (command: string) => Effect.Effect<Exec, AgentError>
  readonly upload: (path: string, content: Uint8Array) => Effect.Effect<void, AgentError>
  readonly download: (path: string) => Effect.Effect<Uint8Array | null, AgentError>
}

export type ClaudeAuth = "subscription" | "api-key"

export type ClaudeAsk = { readonly box: BoxAccess; readonly auth: ClaudeAuth }

export type Ask = {
  readonly key: string
  readonly conversation: string
  readonly box: BoxAccess
  readonly auth: ClaudeAuth
  readonly model: string
  readonly instructions: string
  readonly prompt: string
  readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
}

export const staging = "/home/box/.tether-session"

export const workDirectory = "/work"

export const placeholderFor = (auth: ClaudeAuth): string =>
  auth === "subscription" ? "CLAUDE_CODE_OAUTH_TOKEN=tether-ward" : "ANTHROPIC_API_KEY=tether-ward"

const AnswerJson = Schema.fromJsonString(Answer)

const failed = (detail: string): AgentError | OutOfTokens =>
  Option.getOrElse(outOfTokens(detail), () => new AgentError({ detail }))

const lastLine = (text: string): string => Option.getOrElse(Array.last(String.split("\n")(String.trim(text))), () => "")

const withStderr = (detail: string, stderr: string): string =>
  String.isEmpty(String.trim(stderr)) ? detail : `${detail}: ${lastLine(stderr)}`

const local = (detail: string) =>
  Effect.mapError((error: { readonly message: string }) => new AgentError({ detail: `${detail}: ${error.message}` }))

type Spans = { readonly open: Trace.Open; readonly live: HashMap.HashMap<Trace.SpanKey, Tracer.Span> }

const traced = Effect.gen(function* () {
  const state = yield* Ref.make<Spans>({ open: Trace.initial, live: HashMap.empty() })

  const start = Effect.fnUntraced(function* (action: Extract<Trace.Action, { readonly _tag: "start" }>) {
    const { live } = yield* Ref.get(state)
    const parent = Option.flatMap(action.parent, (key) => HashMap.get(live, key))
    const span = yield* Effect.makeSpan(action.name, {
      attributes: action.attributes,
      ...(Option.isSome(parent) ? { parent: parent.value } : {})
    })
    yield* Ref.update(state, (current) => ({ ...current, live: HashMap.set(current.live, action.key, span) }))
  })

  const end = Effect.fnUntraced(function* (action: Extract<Trace.Action, { readonly _tag: "end" }>) {
    const { live } = yield* Ref.get(state)
    const span = HashMap.get(live, action.key)
    if (Option.isNone(span)) return
    const now = yield* Clock.currentTimeNanos
    Array.forEach(Object.entries(action.attributes), ([key, value]) => span.value.attribute(key, value))
    span.value.end(now, Exit.void)
    yield* Ref.update(state, (current) => ({ ...current, live: HashMap.remove(current.live, action.key) }))
  })

  const apply = (actions: ReadonlyArray<Trace.Action>) =>
    Effect.forEach(actions, (action) => (action._tag === "start" ? start(action) : end(action)), { discard: true })

  const observe = Effect.fnUntraced(function* (event: Event) {
    const { open } = yield* Ref.get(state)
    const stepped = Trace.step(open, event)
    yield* Ref.update(state, (current) => ({ ...current, open: stepped.open }))
    yield* apply(stepped.actions)
  })

  const close = Effect.flatMap(Ref.get(state), ({ open }) => apply(Trace.finish(open)))

  return { observe, close }
})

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
          return `${directory}/answer-${hashed}.json`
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
          const spans = yield* traced
          const handle = yield* spawner.spawn(
            ChildProcess.make(program, rest, { stdin: Stream.make(new TextEncoder().encode(prompt)) })
          )
          const [events, stderr] = yield* Effect.all(
            [
              handle.stdout.pipe(
                Stream.decodeText(),
                Stream.splitLines,
                Stream.filterMap((line) => Result.fromOption(eventOf(line), () => line)),
                Stream.tap(spans.observe),
                Stream.runCollect,
                Effect.ensuring(spans.close)
              ),
              handle.stderr.pipe(Stream.decodeText(), Stream.mkString)
            ],
            { concurrency: 2 }
          )
          yield* handle.exitCode
          return { events, stderr }
        }, Effect.scoped)

        const answered = Effect.fnUntraced(function* (
          input: Ask,
          command: ReadonlyArray<string>,
          session: ClaudeSession,
          kept: string,
          answerPath: string
        ) {
          const startedAt = yield* Clock.currentTimeMillis
          const output = yield* run(command, input.prompt).pipe(
            local("run Claude Code"),
            Effect.ensuring(
              keep(input.box, session, kept).pipe(Effect.catch((error) => Effect.logWarning(error.message)))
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
          return answer
        })

        const askOnce = Effect.fn("ClaudeCode.ask")(function* (input: Ask) {
          const directory = `${options.directory}/${input.conversation}`
          yield* mirror
            .restore(directory, input.conversation)
            .pipe(Effect.catch((error) => Effect.logWarning(error.message)))
          yield* fs.makeDirectory(directory, { recursive: true }).pipe(local("make the conversation directory"))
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
            placeholderFor(input.auth),
            ...argv({
              session,
              resume,
              model: input.model,
              instructions: input.instructions,
              decision: input.decision
            })
          ])
          const answer = yield* answered(input, command, session, kept, answerPath).pipe(
            Effect.ensuring(
              mirror.save(directory, input.conversation).pipe(Effect.catch((error) => Effect.logWarning(error.message)))
            )
          )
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

        const locks = yield* RcMap.make({
          lookup: (_conversation: string) => Semaphore.make(1),
          idleTimeToLive: "1 hour"
        })

        const ask = (input: Ask) =>
          Effect.scoped(
            Effect.flatMap(RcMap.get(locks, input.conversation), (lock) => Semaphore.withPermit(lock, askOnce(input)))
          )

        return ClaudeCode.of({ ask })
      })
    )
}
