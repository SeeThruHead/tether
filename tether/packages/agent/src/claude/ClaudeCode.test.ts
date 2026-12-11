import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Option, Predicate, Ref, Sink, Stream } from "effect"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Mirror, S3Sdk } from "../Mirror.ts"
import { fakeS3 } from "../Mirror.fixtures.ts"
import { sessionOf, sessionPath } from "./Claude.ts"
import { type BoxAccess, ClaudeCode, staging } from "./ClaudeCode.ts"

type World = {
  readonly files: Ref.Ref<ReadonlyMap<string, string>>
  readonly runs: Ref.Ref<ReadonlyArray<ReadonlyArray<string>>>
  readonly seen: Ref.Ref<ReadonlyArray<string>>
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const fixture = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem

  return yield* fs.readFileString(`${import.meta.dirname}/fixtures/${name}.jsonl`)
})

const boxOf = (world: World): BoxAccess => ({
  id: "box:tether-run",
  attach: (command) => Effect.succeed(["attach", "tether-run", ...command]),
  exec: Effect.fnUntraced(function* (command: string) {
    yield* Ref.update(world.seen, (all) => [...all, `exec ${command}`])
    const target = /cp '[^']+' '([^']+)'/.exec(command)?.[1] ?? ""
    yield* Ref.update(world.files, (files) => {
      const staged = files.get(staging) ?? ""

      return new Map([...[...files].filter(([path]) => path !== staging), [target, staged]])
    })

    return { exitCode: 0, stdout: "", stderr: "" }
  }),
  upload: (path, content) =>
    Effect.andThen(
      Ref.update(world.seen, (all) => [...all, `upload ${path}`]),
      Ref.update(world.files, (files) => new Map([...files, [path, decoder.decode(content)]]))
    ),
  download: (path) =>
    Effect.map(Ref.get(world.files), (files) => {
      const found = files.get(path)

      return found === undefined ? null : encoder.encode(found)
    })
})

const spawner = (world: World, stdout: string, stderr: string, conversation: string) =>
  ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      const standard = ChildProcess.isStandardCommand(command) ? command : undefined
      const args = (standard?.args ?? []).map((word) => (Predicate.isString(word) ? word : "(redacted)"))
      yield* Ref.update(world.runs, (all) => [...all, [standard?.command ?? "", ...args]])
      const session = yield* sessionOf(conversation)
      yield* Ref.update(world.files, (files) => new Map([...files, [sessionPath(session), `${stdout.length}`]]))

      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.make(encoder.encode(stdout)),
        stderr: Stream.make(encoder.encode(stderr)),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void)
      })
    }).pipe(Effect.provide(Digest.layerWebCrypto))
  )

const ask = (
  world: World,
  directory: string,
  stdout: string,
  stderr: string,
  key: string,
  box: BoxAccess = boxOf(world),
  mirror: Layer.Layer<Mirror> = Mirror.none
) =>
  Effect.gen(function* () {
    const claude = yield* ClaudeCode

    return yield* claude.ask({
      key,
      conversation: "review-1",
      box,
      auth: "subscription",
      model: "sonnet",
      instructions: "Review it.",
      prompt: "Read note.txt"
    })
  }).pipe(
    Effect.provide(
      ClaudeCode.layer({ directory }).pipe(
        Layer.provide(
          Layer.mergeAll(
            mirror,
            Digest.layerWebCrypto,
            Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner(world, stdout, stderr, "review-1"))
          )
        )
      )
    )
  )

const world = Effect.gen(function* () {
  return {
    files: yield* Ref.make<ReadonlyMap<string, string>>(new Map()),
    runs: yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([]),
    seen: yield* Ref.make<ReadonlyArray<string>>([])
  }
})

const flagAfter = (run: ReadonlyArray<string> | undefined, flag: string) => run?.[run.indexOf(flag) + 1]

describe("ClaudeCode", () => {
  it.effect("runs Claude Code in the box over attach, keeps its session and records the answer for a retry", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const box = yield* world
      const tools = yield* fixture("tools")
      const session = yield* Effect.provide(sessionOf("review-1"), Digest.layerWebCrypto)

      const first = yield* ask(box, directory, tools, "", "review-1/first")
      const again = yield* ask(box, directory, tools, "", "review-1/first")
      const runs = yield* Ref.get(box.runs)
      const kept = yield* fs.readFileString(`${directory}/review-1/claude-session.jsonl`)

      expect(first.tools.map((tool) => tool.name)).toEqual(["Read", "Bash"])
      expect(again).toEqual(first)
      expect(runs).toHaveLength(1)
      expect(runs[0]?.slice(0, 7)).toEqual([
        "attach",
        "tether-run",
        "env",
        "-C",
        "/work",
        "CLAUDE_CODE_OAUTH_TOKEN=tether-ward",
        "claude"
      ])
      expect(flagAfter(runs[0], "--session-id")).toBe(session)
      expect(kept).toBe(`${tools.length}`)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("resumes the session, putting it back first when the box lost it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const box = yield* world
      const tools = yield* fixture("tools")
      const session = yield* Effect.provide(sessionOf("review-1"), Digest.layerWebCrypto)

      yield* ask(box, directory, tools, "", "review-1/first")
      yield* Ref.set(box.files, new Map())
      yield* ask(box, directory, tools, "", "review-1/second")
      const runs = yield* Ref.get(box.runs)
      const seen = yield* Ref.get(box.seen)

      expect(flagAfter(runs[1], "--resume")).toBe(session)
      expect(seen).toEqual([
        `upload ${staging}`,
        `exec mkdir -p "$(dirname '${sessionPath(session)}')" && cp '${staging}' '${sessionPath(session)}' && rm -f '${staging}'`
      ])
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("reads a limit as out of tokens and still keeps the session", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const box = yield* world
      const limit = yield* fixture("limit")

      const failed = yield* Effect.flip(ask(box, directory, limit, "", "review-1/limit"))
      const kept = yield* fs.exists(`${directory}/review-1/claude-session.jsonl`)

      expect(failed._tag).toBe("OutOfTokens")
      expect(kept).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("says what Claude Code printed last when it stopped without a result", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const box = yield* world

      const failed = yield* Effect.flip(
        ask(box, directory, "", "starting\nError: Invalid API key\n", "review-1/broken")
      )

      expect(failed.message).toBe(
        "the agent failed: Claude Code stopped before it gave a result: Error: Invalid API key"
      )
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("resumes straight away when the box still has the session, and says when it cannot put one back", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const box = yield* world
      const tools = yield* fixture("tools")

      yield* ask(box, directory, tools, "", "review-1/first")
      yield* ask(box, directory, tools, "", "review-1/second")
      const seen = yield* Ref.get(box.seen)
      yield* Ref.set(box.files, new Map())

      const refusing: BoxAccess = {
        ...boxOf(box),
        exec: () => Effect.succeed({ exitCode: 1, stdout: "", stderr: "cp: Permission denied\n" })
      }

      const failed = yield* Effect.flip(ask(box, directory, tools, "", "review-1/third", refusing))

      expect(seen).toEqual([])
      expect(failed.message).toBe("the agent failed: put the session back in the box: cp: Permission denied")
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("brings the session and the recorded answers back from the mirror on a host that has never seen them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const first = yield* fs.makeTempDirectoryScoped()
      const second = yield* fs.makeTempDirectoryScoped()
      const box = yield* world
      const tools = yield* fixture("tools")
      const s3 = fakeS3()

      const mirror = Mirror.s3With({
        bucket: "tether-state",
        prefix: "conversations/",
        region: "us-east-1",
        endpoint: Option.none(),
        credentials: Option.none()
      }).pipe(Layer.provide(Layer.mergeAll(Layer.succeed(S3Sdk, S3Sdk.of({ client: s3.client })), BunServices.layer)))

      const answer = yield* ask(box, first, tools, "", "review-1/first", boxOf(box), mirror)
      yield* Ref.set(box.files, new Map())
      const again = yield* ask(box, second, tools, "", "review-1/first", boxOf(box), mirror)
      yield* ask(box, second, tools, "", "review-1/second", boxOf(box), mirror)
      const runs = yield* Ref.get(box.runs)
      const seen = yield* Ref.get(box.seen)

      expect(again).toEqual(answer)
      expect(runs).toHaveLength(2)
      expect(runs[1]).toContain("--resume")
      expect(seen[0]).toBe(`upload ${staging}`)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("runs one ask at a time per conversation, so a duplicate waits and gets the recorded answer", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const box = yield* world
      const tools = yield* fixture("tools")

      const asking = Effect.gen(function* () {
        const claude = yield* ClaudeCode

        const once = claude.ask({
          key: "review-1/first",
          conversation: "review-1",
          box: boxOf(box),
          auth: "api-key",
          model: "sonnet",
          instructions: "Review it.",
          prompt: "Read note.txt"
        })

        return yield* Effect.all([once, once], { concurrency: 2 })
      }).pipe(
        Effect.provide(
          ClaudeCode.layer({ directory }).pipe(
            Layer.provide(
              Layer.mergeAll(
                Mirror.none,
                Digest.layerWebCrypto,
                Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner(box, tools, "", "review-1"))
              )
            )
          )
        )
      )

      const [one, two] = yield* asking
      const runs = yield* Ref.get(box.runs)

      expect(two).toEqual(one)
      expect(runs).toHaveLength(1)
      expect(runs[0]).toContain("ANTHROPIC_API_KEY=tether-ward")
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )
})
