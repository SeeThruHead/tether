import { describe, expect, it } from "@effect/vitest"
import { ConsoleRpcs, Runs } from "@tether/client"
import { Effect, Layer, Option, Random, Ref, Stream, String } from "effect"
import { RpcTest } from "effect/rpc"
import { ConsoleHandlers } from "./ConsoleLive.ts"
import { RunsHandlers } from "./Handlers.ts"
import { tether } from "./testing.fixtures.ts"

const clients = Effect.gen(function* () {
  const harness = yield* tether
  const services = Layer.succeedContext(harness.context)
  const runs = yield* RpcTest.makeClient(Runs).pipe(Effect.provide(RunsHandlers.pipe(Layer.provide(services))))

  const console = yield* RpcTest.makeClient(ConsoleRpcs).pipe(
    Effect.provide(ConsoleHandlers.pipe(Layer.provide(services)))
  )

  return { harness, runs, console }
})

const nonce = Effect.map(Random.nextIntBetween(0, 1_000_000_000), (value) => `${value}`)

describe("the tether RPC API", () => {
  it.live("inspects a repository in a box: counts files and lines and runs its tests", () =>
    Effect.gen(function* () {
      const { runs, harness } = yield* clients
      const result = yield* runs.inspect({ requestId: `cli-${yield* nonce}`, repo: "https://example/repo.git" })
      const commands = yield* Ref.get(harness.recorded.commands)

      expect(result).toMatchObject({
        files: 7,
        lines: 210,
        lastCommit: "abc1234 Prorate using real days",
        testsPassed: true
      })
      expect(result.steps.map((step) => step.name)).toEqual([
        "open box",
        "clone",
        "count",
        "install",
        "test",
        "close box"
      ])
      expect(
        commands.some((command) => String.includes("git clone -q --depth 20 https://example/repo.git")(command))
      ).toBe(true)
    }).pipe(Effect.scoped)
  )

  it.live("asks the agent with and without a repository, and fails a step whose command fails", () =>
    Effect.gen(function* () {
      const { runs } = yield* clients
      const plain = yield* runs.ask({ requestId: `ask-${yield* nonce}`, prompt: "how many tests?", model: "m" })

      const withRepo = yield* runs.ask({
        requestId: `ask-${yield* nonce}`,
        repo: "https://example/repo.git",
        prompt: "and now?",
        model: "m"
      })

      const failed = yield* Effect.flip(
        runs.ask({ requestId: `ask-${yield* nonce}`, repo: "https://example/fails-here.git", prompt: "x", model: "m" })
      )

      expect(plain.answer).toBe("answer to: how many tests?")
      expect(plain.usage).toMatchObject({ model: "m", turns: 2, toolCalls: 1, costUsd: 0.002 })
      expect(withRepo.steps.map((step) => step.name)).toContain("clone")
      expect(failed.message).toBe("clone failed: exit 2: nope")
    }).pipe(Effect.scoped)
  )

  it.live("labels a pull request on request and refuses one the agent gave no decision for", () =>
    Effect.gen(function* () {
      const { runs, harness } = yield* clients

      const opened = (yield* harness.world("POST", "/github/repos/acme/shop/pulls", {
        head: "x",
        base: "main",
        title: "A",
        body: ""
      })).json

      const undecided = (yield* harness.world("POST", "/github/repos/acme/shop/pulls", {
        head: "y",
        base: "main",
        title: "undecided",
        body: ""
      })).json

      const labelled = yield* runs.label({
        requestId: `label-${yield* nonce}`,
        forge: "github",
        owner: "acme",
        repo: "shop",
        number: opened.number,
        model: "m"
      })

      const refused = yield* Effect.flip(
        runs.label({
          requestId: `label-${yield* nonce}`,
          owner: "acme",
          repo: "shop",
          number: undecided.number,
          model: "m"
        })
      )

      const missing = yield* Effect.flip(
        runs.label({ requestId: `label-${yield* nonce}`, owner: "acme", repo: "shop", number: 1, model: "m" })
      )

      expect(labelled.labels).toEqual(["bug", "risky"])
      expect(labelled.reason).toBe("money maths changed")
      expect(refused.message).toContain("no usable decision")
      expect(missing.step).toBe("read pull request")
    }).pipe(Effect.scoped)
  )

  it.live("starts a change and answers with the run to follow", () =>
    Effect.gen(function* () {
      const { runs } = yield* clients

      const started = yield* runs.change({
        requestId: `change-${yield* nonce}`,
        owner: "acme",
        repo: "shop",
        request: "add a coupon test",
        model: "m",
        checkInSeconds: 60
      })

      expect(started.runId).toMatch(/^[0-9a-f]{32}$/)
    }).pipe(Effect.scoped)
  )

  it.live("starts an architecture review and answers with the run to follow", () =>
    Effect.gen(function* () {
      const { runs } = yield* clients

      const started = yield* runs.review({
        requestId: `review-${yield* nonce}`,
        owner: "acme",
        repo: "shop",
        model: "m",
        checkInSeconds: 60
      })

      expect(started.runId).toMatch(/^[0-9a-f]{32}$/)
    }).pipe(Effect.scoped)
  )

  it.live("streams the run list and one run's detail to the console as they change", () =>
    Effect.gen(function* () {
      const { console, harness } = yield* clients
      const filed = (yield* harness.world("POST", "/scenarios/jira-issue", {})).json
      const id = /([0-9a-f]{32})/.exec(filed.tether)?.[1] ?? ""

      const listed = yield* console.watchRuns({ query: filed.key }).pipe(
        Stream.filter((found) => found.some((run) => run.id === id && run.status === "done")),
        Stream.runHead
      )

      const detail = yield* console.watchRun({ id }).pipe(
        Stream.filter((found) => found !== null && found.run.status === "done"),
        Stream.runHead
      )

      const missing = yield* console.watchRun({ id: "nope" }).pipe(Stream.runHead)

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: `still open ${id}`
      })).json

      const open = yield* console.watchRuns({ query: id }).pipe(
        Stream.filter((found) => found.some((run) => run.workflow === "Thread" && run.endedAt === null)),
        Stream.runHead
      )

      expect(Option.isSome(listed)).toBe(true)
      expect(Option.getOrNull(detail)?.steps.map((step) => step.name)).toContain("agent")
      expect(Option.getOrElse(missing, () => "absent")).toBeNull()
      expect(asked.tether).toContain("thread started")
      expect(Option.isSome(open)).toBe(true)
    }).pipe(Effect.scoped)
  )
})
