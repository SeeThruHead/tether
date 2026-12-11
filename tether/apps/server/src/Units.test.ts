import { describe, expect, it } from "@effect/vitest"
import { BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { RunFailed } from "@tether/client"
import { DateTime, Effect, Layer, Option, Random, Redacted, Ref, Schema, String } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { Workflow, WorkflowEngine } from "effect/workflow"
import { Chat } from "./chat/Chat.ts"
import { attemptOf, summaryOf } from "./ConsoleLive.ts"
import { RunsRepo, RunsRepoError } from "./RunsRepo.ts"
import { signal } from "./Signal.ts"
import { note, recorded, step } from "./Steps.ts"
import { runsRepo } from "./testing.fixtures.ts"
import { Thread } from "./workflows/Thread.ts"

const row = (fields: Partial<Parameters<typeof summaryOf>[0]>): Parameters<typeof summaryOf>[0] => ({
  id: "r",
  workflow: "Ask",
  trigger: "cli",
  status: "done",
  input: "{}",
  output: null,
  error: null,
  trace_id: null,
  started_at: DateTime.toDateUtc(DateTime.makeUnsafe(0)),
  ended_at: null,
  steps: 0,
  cost: null,
  resumes: 0,
  latest: null,
  ...fields
})

describe("the console's one-line summary of a run", () => {
  it("prefers the answer, then labels, then the error, then what was asked", () => {
    expect(summaryOf(row({ output: '{"answer":"two tests"}' }))).toBe("two tests")
    expect(summaryOf(row({ output: '{"labels":["bug","docs"]}' }))).toBe("labels: bug, docs")
    expect(summaryOf(row({ output: "null", error: "clone failed" }))).toBe("clone failed")
    expect(summaryOf(row({ input: '{"prompt":"why?"}' }))).toBe("why?")
    expect(summaryOf(row({ input: '{"key":"SHOP-1"}' }))).toBe("SHOP-1")
    expect(summaryOf(row({ input: "not json" }))).toBe("")
  })
})

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const fromJson = (text: string) => Option.getOrNull(decodeJson(text))

const down = new RunsRepoError({ action: "write", detail: "database is down" })

const brokenLog = Layer.succeed(
  RunsRepo,
  RunsRepo.of({
    boot: "b",
    start: () => Effect.fail(down),
    announce: () => Effect.fail(down),
    finish: () => Effect.fail(down),
    step: () => Effect.fail(down),
    attemptStart: () => Effect.fail(down),
    attemptEnd: () => Effect.fail(down),
    event: () => Effect.fail(down),
    eventOnce: () => Effect.fail(down),
    cancelling: () => Effect.fail(down),
    deliver: () => Effect.fail(down),
    listening: () => Effect.fail(down),
    take: () => Effect.fail(down),
    exists: () => Effect.fail(down),
    search: () => Effect.fail(down),
    unfinished: () => Effect.fail(down),
    since: () => Effect.fail(down),
    unannounced: () => Effect.fail(down),
    find: () => Effect.fail(down)
  })
)

const endsRefused = Layer.effect(
  RunsRepo,
  Effect.map(Effect.service(RunsRepo), (repo) => RunsRepo.of({ ...repo, attemptStart: () => Effect.succeed(1) }))
).pipe(Layer.provide(brokenLog))

const Probe = Workflow.make("Probe", {
  payload: { requestId: Schema.String },
  success: Schema.String,
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const ProbeLayer = Probe.toLayer((input, executionId) =>
  recorded("Probe")(
    Effect.gen(function* () {
      yield* note("note", "kept going", false)
      yield* note("note", "once", true)
      const done = yield* step("only step", Schema.String, Effect.succeed("ok"), (value) => value)

      return done.value
    }),
    input,
    executionId
  )
)

const calls = Ref.makeUnsafe(0)

const Flaky = Workflow.make("Flaky", {
  payload: { requestId: Schema.String, retryable: Schema.Boolean },
  success: Schema.String,
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const FlakyLayer = Flaky.toLayer((input, executionId) =>
  recorded("Flaky")(
    Effect.gen(function* () {
      const read = yield* step(
        "read labels",
        Schema.String,
        Effect.gen(function* () {
          const call = yield* Ref.updateAndGet(calls, (count) => count + 1)

          if (call === 1) return yield* Effect.fail({ message: "gitea answered 502", retryable: input.retryable })

          return "bug, docs"
        }),
        (labels) => labels,
        { input: { repo: "sth/tether" }, retry: { times: 2, base: "10 millis" } }
      )

      return read.value
    }),
    input,
    executionId
  )
)

describe("a step with a retry policy", () => {
  it.live("tries a retryable failure again, recording each attempt, and leaves any other failure alone", () =>
    Effect.gen(function* () {
      const tag = yield* Random.nextIntBetween(0, 1_000_000_000)

      const outcome = yield* withRepo(
        Effect.gen(function* () {
          const repo = yield* RunsRepo
          yield* Ref.set(calls, 0)

          const retried = yield* Flaky.execute({ requestId: `flaky-${tag}`, retryable: true }).pipe(
            Effect.provide(FlakyLayer)
          )

          yield* Ref.set(calls, 0)

          const refused = yield* Effect.flip(
            Flaky.execute({ requestId: `fatal-${tag}`, retryable: false }).pipe(Effect.provide(FlakyLayer))
          )

          const attemptsOf = (id: string) =>
            Effect.map(repo.find(id), (found) =>
              Option.match(found, {
                onNone: () => [],
                onSome: ({ attempts }) => attempts.map((attempt) => [attempt.n, attempt.reason, attempt.status])
              })
            )

          const flakyId = yield* Flaky.executionId({ requestId: `flaky-${tag}`, retryable: true })
          const fatalId = yield* Flaky.executionId({ requestId: `fatal-${tag}`, retryable: false })
          const flaky = yield* attemptsOf(flakyId)
          const fatal = yield* attemptsOf(fatalId)

          return { retried, refused: refused.message, flaky, fatal }
        })
      )

      expect(outcome.retried).toBe("bug, docs")
      expect(outcome.flaky).toEqual([
        [1, "first", "failed"],
        [2, "retry", "done"]
      ])
      expect(outcome.refused).toContain("gitea answered 502")
      expect(outcome.fatal).toEqual([[1, "first", "failed"]])
    })
  )
})

describe("a run whose log cannot be written", () => {
  it.effect("still runs to the end: every log write that fails is a warning, not a failure", () =>
    Effect.gen(function* () {
      const result = yield* Probe.execute({ requestId: "cli-probe" }).pipe(
        Effect.provide(ProbeLayer.pipe(Layer.provideMerge(Layer.mergeAll(WorkflowEngine.layerMemory, brokenLog))))
      )

      const halfway = yield* Probe.execute({ requestId: "cli-probe-halfway" }).pipe(
        Effect.provide(ProbeLayer.pipe(Layer.provideMerge(Layer.mergeAll(WorkflowEngine.layerMemory, endsRefused))))
      )

      expect([result, halfway]).toEqual(["ok", "ok"])
      expect(down.message).toBe("could not write in the run log: database is down")
    })
  )
})

const withRepo = <A, E>(effect: Effect.Effect<A, E, RunsRepo | WorkflowEngine.WorkflowEngine>) =>
  effect.pipe(
    Effect.provide(
      Layer.mergeAll(runsRepo, WorkflowEngine.layerMemory).pipe(
        Layer.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layer))
      )
    )
  )

const attemptRow = (fields: Partial<Parameters<typeof attemptOf>[0]>): Parameters<typeof attemptOf>[0] => ({
  step: "agent",
  n: 1,
  reason: "first",
  input: null,
  started_at: DateTime.toDateUtc(DateTime.makeUnsafe(1000)),
  ended_at: null,
  boot: "b1",
  status: "running",
  output: null,
  failure: null,
  ...fields
})

describe("the console's view of an attempt", () => {
  it("keeps a running attempt open, fills in what a failure left out, and drops a row it cannot read", () => {
    expect(Option.map(attemptOf(attemptRow({})), (attempt) => [attempt.endedAt, attempt.failure])).toEqual(
      Option.some([null, null])
    )
    expect(
      Option.map(
        attemptOf(
          attemptRow({
            status: "interrupted",
            ended_at: DateTime.toDateUtc(DateTime.makeUnsafe(2000)),
            failure: '{"tag":"Interrupted","kind":"interrupt","message":"server process b1 stopped"}'
          })
        ),
        (attempt) => [attempt.endedAt, attempt.failure]
      )
    ).toEqual(
      Option.some([
        2000,
        { tag: "Interrupted", kind: "interrupt", message: "server process b1 stopped", detail: null, stack: null }
      ])
    )
    expect(attemptOf(attemptRow({ status: "lost" }))).toEqual(Option.none())
  })
})

describe("the run log", () => {
  it.effect("keeps every attempt: why it started, how it ended, and one cut off by a dead process", () =>
    Effect.gen(function* () {
      const id = `attempts-${yield* Random.nextIntBetween(0, 1_000_000_000)}`

      const found = yield* withRepo(
        Effect.gen(function* () {
          const repo = yield* RunsRepo
          yield* repo.start({ id, workflow: "Review", trigger: "cli", input: { requestId: id }, traceId: "" })

          const first = yield* repo.attemptStart({
            runId: id,
            step: "open pull request",
            input: { repo: "x" },
            startedAt: 1000
          })

          yield* repo.attemptEnd({
            runId: id,
            step: "open pull request",
            n: first,
            status: "failed",
            endedAt: 1400,
            output: null,
            failure: { tag: "ForgeError", message: "gitea answered 502", kind: "failure" }
          })

          const second = yield* repo.attemptStart({
            runId: id,
            step: "open pull request",
            input: { repo: "x" },
            startedAt: 3000
          })

          yield* repo.attemptEnd({
            runId: id,
            step: "open pull request",
            n: second,
            status: "done",
            endedAt: 3300,
            output: { number: 41 },
            failure: null
          })
          yield* repo.attemptStart({ runId: id, step: "agent", input: null, startedAt: 4000 })
          yield* repo.attemptStart({ runId: id, step: "agent", input: null, startedAt: 9000 })

          return yield* repo.find(id)
        })
      )

      const attempts = Option.getOrThrow(found).attempts

      expect(attempts.map((attempt) => [attempt.step, attempt.n, attempt.reason, attempt.status])).toEqual([
        ["open pull request", 1, "first", "failed"],
        ["open pull request", 2, "retry", "done"],
        ["agent", 1, "first", "interrupted"],
        ["agent", 2, "restart", "running"]
      ])
      expect(fromJson(attempts[0]?.failure ?? "null")).toMatchObject({ tag: "ForgeError", kind: "failure" })
      expect(fromJson(attempts[1]?.output ?? "null")).toEqual({ number: 41 })
      expect(fromJson(attempts[2]?.failure ?? "null")).toMatchObject({ tag: "Interrupted", kind: "interrupt" })
      expect([attempts[1]?.ended_at?.getTime(), attempts[3]?.ended_at]).toEqual([3300, null])
    })
  )

  it.effect("adds up model spend from agent steps, whose cost sits under answer", () =>
    Effect.gen(function* () {
      const id = `spend-${yield* Random.nextIntBetween(0, 1_000_000_000)}`

      const agentStep = (name: string, output: unknown) => ({
        runId: id,
        name,
        status: "done" as const,
        ms: 10,
        detail: "",
        output,
        traceId: "",
        spanId: "",
        startedAt: 0
      })

      const found = yield* withRepo(
        Effect.gen(function* () {
          const repo = yield* RunsRepo
          yield* repo.start({ id, workflow: "Review", trigger: "cli", input: { requestId: id }, traceId: "" })
          yield* repo.step(agentStep("agent 1", { _tag: "answered", answer: { cost: 1.25, turns: 3 } }))
          yield* repo.step(agentStep("agent 1 after wait 1", { _tag: "answered", answer: { cost: 0.5, turns: 1 } }))
          yield* repo.step(agentStep("agent 2", { _tag: "outOfTokens", detail: "limit", retryInMs: 10 }))
          yield* repo.step(agentStep("install", { cost: 99 }))

          return yield* repo.find(id)
        })
      )

      expect(Option.map(found, ({ run }) => run.cost)).toEqual(Option.some(1.75))
    })
  )

  it.effect("refuses a query it cannot run, says whether a run is still open, and drops a repeated message", () =>
    Effect.gen(function* () {
      const id = `units-${yield* Random.nextIntBetween(0, 1_000_000_000)}`

      const results = yield* withRepo(
        Effect.gen(function* () {
          const repo = yield* RunsRepo
          const refused = yield* Effect.flip(repo.search("", -1))
          yield* repo.start({ id, workflow: "Thread", trigger: "cli", input: { requestId: id }, traceId: "" })
          const open = yield* repo.exists(id)
          const first = yield* signal(Thread, id, { text: "hello", source: `s-${id}` })
          const again = yield* signal(Thread, id, { text: "hello", source: `s-${id}` })
          const taken = yield* repo.take(id)
          yield* repo.finish(id, { status: "done", output: null, error: null })
          const closed = yield* repo.exists(id)

          return { refused, open, first, again, taken, closed }
        })
      )

      expect(results.refused.message).toContain("could not")
      expect([results.open, results.closed]).toEqual([true, false])
      expect([results.first, results.again]).toEqual([true, false])
      expect(results.taken).toEqual(["hello"])
    })
  )
})

const chatWith = (answers: (url: string) => Response, config: { readonly bot: boolean }) =>
  Chat.layer({
    slack: {
      api: "http://slack.test",
      bot: config.bot ? Option.some(Redacted.make("b")) : Option.none(),
      app: Option.some(Redacted.make("a"))
    },
    discord: { api: "http://discord.test", token: Option.some(Redacted.make("d")), gateway: Option.none() },
    intercom: { api: "http://intercom.test", token: Option.some(Redacted.make("i")) }
  }).pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, answers(request.url))))
      )
    )
  )

const json = (body: string, status = 200) => new Response(body, { status })

const answers = (url: string) => {
  if (String.includes("chat.postMessage")(url)) return json('{"ok":false,"error":"channel_not_found"}')

  if (String.includes("reactions.add")(url)) return json('{"ok":false}')

  if (String.includes("apps.connections.open")(url)) return json('{"ok":true}')

  if (String.includes("typing")(url)) return new Response(null, { status: 204 })

  if (String.includes("discord")(url)) return json('{"message":"Missing Access"}', 403)

  return json('"strange"')
}

describe("Chat", () => {
  it.effect("says what went wrong talking to Slack, Discord and Intercom", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([])

      const errors = yield* Effect.gen(function* () {
        const chat = yield* Chat
        const slackPost = yield* Effect.flip(chat.post({ platform: "slack", channel: "C1", thread: "1" }, "hi"))
        const reaction = yield* Effect.flip(chat.acknowledge({ platform: "slack", channel: "C1", thread: "1" }, "1"))
        const socket = yield* Effect.flip(chat.slackSocketUrl)
        const discordPost = yield* Effect.flip(chat.post({ platform: "discord", channel: "c", thread: "m" }, "hi"))
        yield* chat.acknowledge({ platform: "discord", channel: "c", thread: "m" }, "m")
        yield* chat.acknowledge({ platform: "intercom", channel: "1", thread: "1" }, "1")
        yield* chat.post({ platform: "intercom", channel: "1", thread: "1" }, "hi")
        yield* Ref.set(seen, ["done"])

        return [slackPost.message, reaction.message, socket.message, discordPost.message]
      }).pipe(Effect.provide(chatWith(answers, { bot: true })))

      const strange = yield* Effect.flip(
        Effect.gen(function* () {
          return yield* (yield* Chat).post({ platform: "slack", channel: "C1", thread: "1" }, "hi")
        }).pipe(Effect.provide(chatWith(() => json('"strange"'), { bot: true })))
      )

      const tokenless = yield* Effect.flip(
        Effect.gen(function* () {
          return yield* (yield* Chat).post({ platform: "slack", channel: "C1", thread: "1" }, "hi")
        }).pipe(Effect.provide(chatWith(() => json('{"ok":true}'), { bot: false })))
      )

      const socket = yield* Effect.gen(function* () {
        return yield* (yield* Chat).slackSocketUrl
      }).pipe(Effect.provide(chatWith(() => json('{"ok":true,"url":"wss://slack"}'), { bot: true })))

      expect(errors).toEqual([
        "chat could not chat.postMessage: channel_not_found",
        "chat could not reactions.add: not ok",
        "chat could not open a Slack socket: no url",
        expect.stringContaining("chat could not /channels/c/messages")
      ])
      expect(strange.message).toContain("chat could not chat.postMessage")
      expect(tokenless.message).toBe("chat could not chat.postMessage: no chat.postMessage token configured")
      expect(socket).toBe("wss://slack")
      const handled = yield* Ref.get(seen)
      expect(handled).toEqual(["done"])
    })
  )
})
