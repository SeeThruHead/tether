import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { ConsoleRpcs, RunDetail } from "./Console.ts"

describe("ConsoleRpcs", () => {
  it("streams the run list and one run's detail", () => {
    expect([...ConsoleRpcs.requests.keys()]).toEqual(["watchRuns", "watchRun"])
  })

  it.effect("reads a run's detail with its steps and events", () =>
    Effect.gen(function* () {
      const detail = yield* Schema.decodeEffect(RunDetail)({
        run: {
          id: "r",
          workflow: "Triage",
          trigger: "jira",
          status: "done",
          startedAt: 0,
          endedAt: 10,
          steps: 1,
          cost: 0.01,
          resumes: 1,
          latest: "finished: done",
          summary: "labels: bug"
        },
        input: "{}",
        output: null,
        error: null,
        traceId: null,
        steps: [
          {
            name: "agent",
            status: "done",
            ms: 9,
            detail: "ok",
            output: null,
            startedAt: 1,
            attempts: 2,
            traceId: null,
            spanId: null
          }
        ],
        attempts: [
          {
            step: "agent",
            n: 1,
            reason: "first",
            input: '{"model":"m"}',
            startedAt: 1,
            endedAt: null,
            boot: "b1",
            status: "interrupted",
            output: null,
            failure: { tag: "Interrupted", message: "process died", kind: "interrupt", detail: null, stack: null }
          }
        ],
        events: [{ at: 2, kind: "crash drill", detail: "killed" }]
      })

      expect(detail.steps[0]?.attempts).toBe(2)
      expect(detail.attempts[0]?.failure?.kind).toBe("interrupt")
      expect(detail.events[0]?.kind).toBe("crash drill")
    })
  )
})
