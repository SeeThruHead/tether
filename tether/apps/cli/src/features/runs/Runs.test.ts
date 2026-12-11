import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { RunFailed, Runs } from "@tether/client"
import { Effect, Layer, Ref, String } from "effect"
import { Command } from "effect/cli"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"
import { TestConsole } from "effect/testing"
import { RunsClient, runCommand, runCommandWith } from "./Runs.ts"

const step = (name: string, ms: number) => ({ name, ms, detail: `${name} done` })

const usage = {
  model: "gpt-6-luna",
  turns: 3,
  toolCalls: 2,
  inputTokens: 2440,
  outputTokens: 99,
  cachedTokens: 0,
  costUsd: 0.0003
}

const run = Effect.fnUntraced(
  function* (args: ReadonlyArray<string>) {
    const requests = yield* Ref.make<ReadonlyArray<unknown>>([])

    const record = <A>(request: unknown, result: A) =>
      Effect.as(
        Ref.update(requests, (all) => [...all, request]),
        result
      )

    const client = Layer.mock(RunsClient)({
      inspect: (input) =>
        record(input, {
          box: "tether-1",
          steps: [step("open box", 150), step("test", 80)],
          files: 4,
          lines: 20,
          lastCommit: "83d0b75 A tiny cart library",
          testsPassed: !String.includes("broken")(input.repo),
          testOutput: "2 pass"
        }),
      ask: (input) =>
        record(input, { box: "tether-2", steps: [step("agent", 9200)], answer: "two tests, both pass", usage }),
      label: (input) =>
        record(input, {
          box: "tether-3",
          steps: [step("apply labels", 130)],
          labels: ["bug", "risky"],
          reason: "money maths",
          usage
        }),
      change: (input) => record(input, { runId: "run-9" }),
      review: (input) => record(input, { runId: "run-10" }),
      cancel: (input) => record(input, { runId: input.runId, workflow: "Label" })
    })

    yield* Command.runWith(Command.make("tether").pipe(Command.withSubcommands([runCommandWith(client)])), {
      version: "0"
    })(args)

    return { requests: yield* Ref.get(requests), output: (yield* TestConsole.logLines).join("\n") }
  },
  Effect.provide(Layer.merge(TestConsole.layer, BunServices.layer))
)

describe("tether run", () => {
  it.effect("inspects a repo and prints the facts and each step's time", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "inspect", "--repo", "https://example/repo.git", "--request-id", "r1"])

      expect(result.requests).toEqual([{ requestId: "r1", repo: "https://example/repo.git" }])
      expect(result.output).toContain("4 files, 20 lines, tests passed")
      expect(result.output).toMatch(/open box\s+0\.15s/)
    })
  )

  it.effect("asks with a repo and a fresh request id, and prints the answer and spend", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "ask", "--prompt", "how many tests?", "--repo", "https://example/repo.git"])

      expect(result.requests).toEqual([
        { requestId: "cli-0", prompt: "how many tests?", model: "gpt-6-sol", repo: "https://example/repo.git" }
      ])
      expect(result.output).toContain("two tests, both pass")
      expect(result.output).toContain("$0.0003")
    })
  )

  it.effect("asks without a repo", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "ask", "--prompt", "hi", "--request-id", "r2", "--model", "gpt-6-luna"])

      expect(result.requests).toEqual([{ requestId: "r2", prompt: "hi", model: "gpt-6-luna" }])
    })
  )

  it.effect("labels a pull request and prints the labels and why", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "label", "--pr", "3", "--request-id", "r3"])

      expect(result.requests).toEqual([
        { requestId: "r3", owner: "sth", repo: "tether-playground", number: 3, model: "gpt-6-sol" }
      ])
      expect(result.output).toContain("labels: bug, risky\nmoney maths")
    })
  )

  it.effect("cancels a run with its reason and says which workflow it was", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "cancel", "--run", "abc123", "--reason", "the PR is merged"])

      expect(result.requests).toEqual([{ runId: "abc123", reason: "the PR is merged" }])
      expect(result.output).toContain("cancelled Label run abc123")
    })
  )

  it.effect("says when the tests failed", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "inspect", "--repo", "https://example/broken.git", "--request-id", "r4"])

      expect(result.output).toContain("tests failed")
    })
  )

  it.effect("talks to the server over RPC", () =>
    Effect.gen(function* () {
      const server = RpcServer.layerHttp({ group: Runs, path: "/rpc", protocol: "http" }).pipe(
        Layer.provide(
          Runs.toLayer(
            Effect.succeed({
              inspect: () => Effect.fail(new RunFailed({ step: "clone", detail: "exit 128" })),
              ask: (input) => Effect.succeed({ box: "b", steps: [], answer: `echo ${input.prompt}`, usage }),
              label: () => Effect.fail(new RunFailed({ step: "agent", detail: "no decision" })),
              change: () => Effect.succeed({ runId: "run-1" }),
              review: () => Effect.succeed({ runId: "run-2" }),
              cancel: (input) => Effect.succeed({ runId: input.runId, workflow: "Review" })
            })
          )
        ),
        Layer.provide(RpcSerialization.layerNdjson)
      )

      const { handler, dispose } = HttpRouter.toWebHandler(server, { disableLogger: true })

      const fetch: typeof globalThis.fetch = Object.assign(
        (input: Parameters<typeof globalThis.fetch>[0], init?: Parameters<typeof globalThis.fetch>[1]) =>
          handler(input instanceof Request ? input : new Request(input.toString(), init)),
        { preconnect: globalThis.fetch.preconnect }
      )

      const { answered, failed, refused, changing, reviewing } = yield* Effect.gen(function* () {
        const client = yield* RunsClient

        return {
          answered: yield* client.ask({ requestId: "r", prompt: "hi", model: "m" }),
          failed: yield* Effect.flip(client.inspect({ requestId: "r", repo: "x" })),
          refused: yield* Effect.flip(client.label({ requestId: "r", owner: "o", repo: "r", number: 1, model: "m" })),
          changing: yield* client.change({
            requestId: "r",
            owner: "o",
            repo: "r",
            request: "fix it",
            model: "m",
            checkInSeconds: 60
          }),
          reviewing: yield* client.review({ requestId: "r", owner: "o", repo: "r", model: "m", checkInSeconds: 60 })
        }
      }).pipe(
        Effect.provide(RunsClient.layer("http://tether.test/rpc")),
        Effect.provideService(FetchHttpClient.Fetch, fetch)
      )

      yield* Effect.promise(dispose)

      expect(answered.answer).toBe("echo hi")
      expect(failed.message).toBe("clone failed: exit 128")
      expect(refused.message).toBe("agent failed: no decision")
      expect(changing.runId).toBe("run-1")
      expect(reviewing.runId).toBe("run-2")
    })
  )

  it("points the real command at the server's RPC address", () => {
    expect(runCommand("http://localhost:7700/rpc").name).toBe("run")
  })

  it.effect("asks for a change and prints where to follow it", () =>
    Effect.gen(function* () {
      const result = yield* run([
        "run",
        "change",
        "--request",
        "fix proration",
        "--request-id",
        "r5",
        "--check-in",
        "60"
      ])

      expect(result.requests).toEqual([
        {
          requestId: "r5",
          owner: "sth",
          repo: "acme-billing",
          request: "fix proration",
          model: "gpt-6-sol",
          checkInSeconds: 60
        }
      ])
      expect(result.output).toContain("http://localhost:7700/console/runs/run-9")
    })
  )

  it.effect("sends an empty repo name when --repo has no owner/name slash", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "change", "--repo", "solo", "--request", "x", "--request-id", "r6"])

      expect(result.requests).toEqual([expect.objectContaining({ owner: "solo", repo: "" })])
    })
  )

  it.effect("starts an architecture review of sth-life with Astra and prints where to follow it", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "review", "--request-id", "r7"])

      expect(result.requests).toEqual([
        { requestId: "r7", owner: "sth", repo: "sth-life", model: "gpt-6-astra", checkInSeconds: 86400 }
      ])
      expect(result.output).toContain("http://localhost:7700/console/runs/run-10")
    })
  )

  it.effect("reviews another repo, with an empty name when --repo has no slash", () =>
    Effect.gen(function* () {
      const result = yield* run(["run", "review", "--repo", "solo", "--request-id", "r8"])

      expect(result.requests).toEqual([expect.objectContaining({ owner: "solo", repo: "" })])
    })
  )
})
