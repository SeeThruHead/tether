import { describe, expect, it } from "@effect/vitest"
import type { AttemptView, RunDetail, StepView } from "@tether/client"
import { crashed, failed, waiting } from "../sample/sample.fixtures.ts"
import { bootsOf, eventsOf, toExecution } from "./execution.ts"

const step = (name: string, status: StepView["status"], overrides: Partial<StepView> = {}): StepView => ({
  name,
  status,
  ms: 100,
  detail: `${name} ${status}`,
  output: '{"ok":true}',
  startedAt: 1000,
  attempts: 1,
  traceId: null,
  spanId: null,
  ...overrides
})

const attempt = (overrides: Partial<AttemptView>): AttemptView => ({
  step: "push",
  n: 1,
  reason: "first",
  input: null,
  startedAt: 1000,
  endedAt: 1100,
  boot: "aaaaaaaa-1111",
  status: "done",
  output: '{"pushed":true}',
  failure: null,
  ...overrides
})

const detailWith = (overrides: Partial<RunDetail>): RunDetail => ({ ...crashed, ...overrides })

describe("a run as an Effect workflow execution", () => {
  it("turns each recorded attempt into its outcome", () => {
    const run = toExecution(
      detailWith({
        steps: [step("push", "done")],
        attempts: [
          attempt({
            n: 1,
            status: "failed",
            failure: {
              tag: "ForgeError",
              message: "502",
              kind: "failure",
              detail: { retryable: true },
              stack: "at push"
            }
          }),
          attempt({
            n: 2,
            status: "interrupted",
            failure: { tag: "Interrupted", message: "server stopped", kind: "interrupt", detail: null, stack: null }
          }),
          attempt({ n: 3, status: "accepted", output: '{"exitCode":1}' }),
          attempt({ n: 4, status: "running", endedAt: null }),
          attempt({ n: 5, status: "done", input: '{"ref":"main"}' })
        ]
      })
    )

    const outcomes = run.groups.at(0)?.attempts.map((each) => each.outcome._tag)
    expect(outcomes).toEqual(["failure", "interrupted", "accepted", "pending", "success"])
    expect(run.groups.at(0)?.attempts.at(0)?.outcome).toMatchObject({
      error: { retryable: true, stack: "at push", detail: { retryable: true } }
    })
    expect(run.groups.at(0)?.input).toBeUndefined()
  })

  it("keeps a step's input, and calls a failure without the flag not retryable", () => {
    const run = toExecution(
      detailWith({
        steps: [step("push", "failed")],
        attempts: [
          attempt({
            input: '{"ref":"main"}',
            status: "failed",
            failure: { tag: "X", message: "no", kind: "defect", detail: null, stack: null }
          })
        ]
      })
    )

    expect(run.groups.at(0)?.input).toEqual({ ref: "main" })
    expect(run.groups.at(0)?.attempts.at(0)?.outcome).toMatchObject({ error: { retryable: false } })
  })

  it("gives a step with no recorded attempts one attempt that matches how it ended", () => {
    const run = toExecution(
      detailWith({
        attempts: [],
        steps: [step("a", "done"), step("b", "failed"), step("c", "accepted"), step("agent 1", "running")]
      })
    )

    expect(run.groups.map((group) => [group.kind, group.attempts.at(0)?.outcome._tag, group.end])).toEqual([
      ["activity", "success", 1100],
      ["activity", "failure", 1100],
      ["activity", "accepted", 1100],
      ["agent", "pending", null]
    ])
  })

  it("follows the server processes a run lived on", () => {
    expect(bootsOf(failed).map((boot) => boot.id)).toEqual(["40582aa1", "649d537b"])
    expect(bootsOf(failed).at(0)?.to).not.toBeNull()
    expect(bootsOf(failed).at(-1)?.to).toBeNull()
    expect(toExecution(crashed).boot).toBe("unknown")
  })

  it("numbers every event in time order, run events, attempts and unrecorded steps alike", () => {
    const events = eventsOf(
      detailWith({
        events: ["crash drill", "resumed", "failed", "finished", "waiting", "woke", "message", "started"].map(
          (kind, index) => ({
            at: 500 + index,
            kind,
            detail: kind
          })
        ),
        steps: [
          step("push", "done"),
          step("old", "done"),
          step("bad", "failed"),
          step("ok", "accepted"),
          step("now", "running")
        ],
        attempts: [
          attempt({ status: "done" }),
          attempt({ n: 2, status: "running", endedAt: null }),
          attempt({ n: 3, status: "accepted", endedAt: null }),
          attempt({ n: 4, status: "done", output: null })
        ]
      })
    )

    expect(events.map((event) => event.n)).toEqual(events.map((_, index) => index + 1))
    expect(events.slice(0, 8).map((event) => event.kind)).toEqual([
      "server restarted",
      "resumed",
      "failed",
      "finished",
      "deferred awaited",
      "deferred completed",
      "message",
      "started"
    ])
    expect(events.map((event) => event.kind)).toEqual(
      expect.arrayContaining(["attempt started", "completed", "accepted failure", "scheduled", "attempt failed"])
    )
  })

  it("shows what a live run is doing, and a finished run's result or error", () => {
    expect(toExecution({ ...waiting, run: { ...waiting.run, latest: "waiting for review" } }).currentDetails).toBe(
      "waiting for review"
    )
    expect(toExecution({ ...waiting, run: { ...waiting.run, latest: null } }).currentDetails).toBeUndefined()
    expect(toExecution(failed).result).toBe(failed.error)
    expect(toExecution(detailWith({ error: null, output: '{"done":1}' })).result).toEqual({ done: 1 })
    expect(toExecution(detailWith({ error: null, output: null })).result).toBeUndefined()
  })
})
