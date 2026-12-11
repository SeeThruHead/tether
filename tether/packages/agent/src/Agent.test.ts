import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Option, Predicate, Ref } from "effect"
import { Agent, outOfTokens } from "./Agent.ts"
import { ClaudeCode, type BoxAccess } from "./claude/ClaudeCode.ts"
import { Mirror, MirrorError } from "./Mirror.ts"
import type { Answer } from "./Answer.ts"
import type { Ask } from "./pi/Pi.ts"

const answer: Answer = {
  text: "two tests, both pass",
  transcript: [{ role: "tool call", text: "bun test", tool: "bash", failed: false, at: 0, ms: 120 }],
  decision: null,
  tools: [{ name: "bash", arguments: "{}", failed: false }],
  turns: 2,
  tokens: { input: 100, output: 20, cached: 0 },
  cost: 0.001
}

const input = {
  key: "run-1",
  box: { id: "box:tether-run-1", cwd: "/work", command: ["docker", "exec", "-i", "tether-run-1", "pi-env"] },
  model: "gpt-6-luna",
  instructions: "be brief",
  prompt: "how many tests?"
}

describe("Agent", () => {
  it.effect("runs the conversation in the run's own directory and box and returns the answer", () =>
    Effect.gen(function* () {
      const agent = yield* Effect.provide(
        Agent,
        Agent.layerWith({
          daemonFor: (arch) => `/daemons/linux-${arch}`,
          ask: (request: Ask) => Promise.resolve({ ...answer, text: `${request.directory} ${request.key}` })
        })({ directory: "/state/agent", credentials: "/config/credentials.json", arch: "arm64" }).pipe(
          Layer.provide(Mirror.none)
        )
      )

      const got = yield* agent.ask(input)

      expect(agent.daemon).toBe("/daemons/linux-arm64")
      expect(got).toEqual({ ...answer, text: "/state/agent/run-1 run-1" })
    })
  )

  it.effect("keeps a shared conversation's directory and hands the knowledge and reading tools Effect's fetch", () =>
    Effect.gen(function* () {
      const agent = yield* Effect.provide(
        Agent,
        Agent.layerWith({
          daemonFor: () => "",
          ask: (request: Ask) =>
            Promise.resolve({
              ...answer,
              text: [
                request.directory,
                request.box === undefined,
                request.knowledge?.baseUrl,
                request.knowledge?.fetch === globalThis.fetch,
                request.reading?.allow.join(","),
                request.reading?.fetch === globalThis.fetch
              ].join(" ")
            })
        })({ directory: "/state/agent", credentials: "/c", arch: "arm64" }).pipe(Layer.provide(Mirror.none))
      )

      const { box: _, ...withoutBox } = input

      const got = yield* agent.ask({
        ...withoutBox,
        conversation: "thread-7",
        knowledge: { baseUrl: "http://help.test" },
        reading: { allow: ["effect.website"], limit: 1000 }
      })

      expect(got.text).toBe("/state/agent/thread-7 true http://help.test true effect.website true")
    })
  )

  it.effect("turns a failed conversation into an AgentError", () =>
    Effect.gen(function* () {
      const agent = yield* Effect.provide(
        Agent,
        Agent.layerWith({
          daemonFor: () => "",
          ask: () => Promise.reject(new Error("model_not_found"))
        })({ directory: "/d", credentials: "/c", arch: "x64" }).pipe(Layer.provide(Mirror.none))
      )

      const error = yield* Effect.flip(agent.ask(input))

      expect(error.message).toBe("the agent failed: model_not_found")
    })
  )

  it.effect("says what was thrown when it is not an Error", () =>
    Effect.gen(function* () {
      const agent = yield* Effect.provide(
        Agent,
        Agent.layerWith({ daemonFor: () => "", ask: () => Promise.reject("socket closed") })({
          directory: "/d",
          credentials: "/c",
          arch: "x64"
        }).pipe(Layer.provide(Mirror.none))
      )

      expect((yield* Effect.flip(agent.ask(input))).detail).toBe("socket closed")
    })
  )

  it.effect("reports a ChatGPT usage limit as out of tokens, with the wait the model asked for", () =>
    Effect.gen(function* () {
      const agent = yield* Effect.provide(
        Agent,
        Agent.layerWith({
          daemonFor: () => "",
          ask: () =>
            Promise.reject(
              new Error(
                'the agent did not answer: {"status":"unanswered","reason":"model_error","detail":"You have hit your ChatGPT usage limit (plus plan). Try again in ~42 min."}'
              )
            )
        })({ directory: "/state/agent", credentials: "/c", arch: "x64" }).pipe(Layer.provide(Mirror.none))
      )

      const error = yield* Effect.flip(agent.ask(input))

      expect(error._tag).toBe("OutOfTokens")
      expect(Predicate.isTagged(error, "OutOfTokens") ? error.retryInMs : 0).toBe(42 * 60_000)
      expect(error.message).toContain("out of tokens")
    })
  )

  it.effect("keeps every other failure an agent error", () =>
    Effect.gen(function* () {
      const agent = yield* Effect.provide(
        Agent,
        Agent.layerWith({ daemonFor: () => "", ask: () => Promise.reject("box went away") })({
          directory: "/state/agent",
          credentials: "/c",
          arch: "x64"
        }).pipe(Layer.provide(Mirror.none))
      )

      const error = yield* Effect.flip(agent.ask(input))

      expect(error._tag).toBe("AgentError")
      expect(error.message).toBe("the agent failed: box went away")
    })
  )

  it("waits half an hour for a usage limit with no reset time and two minutes for a short rate limit", () => {
    expect(Option.map(outOfTokens("usage_limit_reached"), (limit) => limit.retryInMs)).toEqual(Option.some(1_800_000))
    expect(Option.map(outOfTokens("429 Too Many Requests"), (limit) => limit.retryInMs)).toEqual(Option.some(120_000))
    expect(outOfTokens("exit 1: no such file")).toEqual(Option.none())
  })

  it.effect(
    "restores the conversation from the mirror before a turn and saves it after, even when the turn fails",
    () =>
      Effect.gen(function* () {
        const seen = yield* Ref.make<ReadonlyArray<string>>([])
        const note = (what: string) => Ref.update(seen, (all) => [...all, what])

        const mirror = Layer.succeed(
          Mirror,
          Mirror.of({
            restore: (directory, conversation) =>
              Effect.andThen(
                note(`restore ${directory} ${conversation}`),
                conversation === "thread-7"
                  ? Effect.void
                  : Effect.fail(new MirrorError({ action: "list agent/run-1/", detail: "no network" }))
              ),
            save: (directory, conversation) =>
              Effect.andThen(
                note(`save ${directory} ${conversation}`),
                Effect.fail(new MirrorError({ action: "store main.jsonl", detail: "the bucket is gone" }))
              )
          })
        )

        const agent = yield* Effect.provide(
          Agent,
          Agent.layerWith({
            daemonFor: () => "",
            ask: (request: Ask) =>
              request.prompt === "fail" ? Promise.reject(new Error("model down")) : Promise.resolve(answer)
          })({ directory: "/state/agent", credentials: "/c", arch: "x64" }).pipe(Layer.provide(mirror))
        )

        yield* agent.ask({ ...input, conversation: "thread-7" })
        const failed = yield* Effect.flip(agent.ask({ ...input, prompt: "fail" }))

        expect(failed.message).toBe("the agent failed: model down")
        const calls = yield* Ref.get(seen)

        expect(calls).toEqual([
          "restore /state/agent/thread-7 thread-7",
          "save /state/agent/thread-7 thread-7",
          "restore /state/agent/run-1 run-1",
          "save /state/agent/run-1 run-1"
        ])
      })
  )

  it.effect("hands a step with a Claude Code box to Claude Code, and says when this server has none", () =>
    Effect.gen(function* () {
      const asked = yield* Ref.make<ReadonlyArray<string>>([])

      const box: BoxAccess = {
        id: "box:tether-run-1",
        attach: (command) => Effect.succeed(command),
        exec: () => Effect.succeed({ exitCode: 0, stdout: "", stderr: "" }),
        upload: () => Effect.void,
        download: () => Effect.succeed(null)
      }

      const pi = Agent.layerWith({
        daemonFor: (arch) => `/daemons/linux-${arch}`,
        ask: () => Promise.reject(new Error("Pi was asked"))
      })({ directory: "/state/agent", credentials: "/c", arch: "x64" })

      const claude = Layer.succeed(
        ClaudeCode,
        ClaudeCode.of({
          ask: (request) =>
            Effect.as(
              Ref.update(asked, (all) => [...all, `${request.conversation} ${request.auth} ${request.box.id}`]),
              answer
            )
        })
      )

      const withClaude = yield* Effect.provide(Agent, pi.pipe(Layer.provide(Layer.mergeAll(Mirror.none, claude))))
      const without = yield* Effect.provide(Agent, pi.pipe(Layer.provide(Mirror.none)))
      const got = yield* withClaude.ask({ ...input, claude: { box, auth: "api-key" } })
      const missing = yield* Effect.flip(without.ask({ ...input, claude: { box, auth: "api-key" } }))

      const seen = yield* Ref.get(asked)

      expect(got).toEqual(answer)
      expect(seen).toEqual(["run-1 api-key box:tether-run-1"])
      expect(missing.message).toBe("the agent failed: Claude Code is not set up on this server")
    })
  )
})
