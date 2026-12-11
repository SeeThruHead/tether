import { describe, expect, it } from "@effect/vitest"
import type { AttemptView, RunDetail, StepView } from "@tether/client"
import { failed, waiting } from "../sample/sample.fixtures.ts"
import { bannersOf } from "./banners.ts"

const live = (detail: RunDetail, overrides: Partial<RunDetail>): RunDetail => ({
  ...detail,
  run: { ...detail.run, endedAt: null, status: "running" },
  ...overrides
})

const running = (name: string): StepView => ({
  name,
  status: "running",
  ms: 0,
  detail: "running",
  output: null,
  startedAt: 0,
  attempts: 1,
  traceId: null,
  spanId: null
})

const attempt = (step: string, n: number, overrides: Partial<AttemptView>): AttemptView => ({
  step,
  n,
  reason: n === 1 ? "first" : "retry",
  input: null,
  startedAt: n * 1000,
  endedAt: n * 1000 + 500,
  boot: "b1",
  status: "failed",
  output: null,
  failure: { tag: "ForgeError", message: "gitea answered 502", kind: "failure", detail: null, stack: null },
  ...overrides
})

describe("why a live run is not moving", () => {
  it("says nothing about a run that has ended", () => {
    expect(bannersOf(failed, 0)).toEqual([])
  })

  it("calls a run waiting for a reply calm, and says for how long", () => {
    const parked = live(waiting, {
      steps: [],
      events: [{ at: 0, kind: "waiting", detail: "round 2: for review on #2, or a reminder in 1d" }]
    })

    expect(bannersOf(parked, 90_000)).toEqual([
      expect.objectContaining({ tone: "calm", title: "Waiting", text: expect.stringContaining("for 1m 30s") })
    ])
  })

  it("explains a wait for model tokens", () => {
    const tokens = live(waiting, {
      steps: [],
      events: [{ at: 0, kind: "waiting", detail: "agent wait 1: out of tokens, resuming in 2m 12s" }]
    })

    expect(bannersOf(tokens, 60_000)).toEqual([expect.objectContaining({ title: "Out of model tokens" })])
  })

  it("names a running step on a later attempt and what the last attempt hit", () => {
    const retrying = live(waiting, {
      events: [],
      steps: [running("read labels")],
      attempts: [
        attempt("read labels", 1, {}),
        attempt("read labels", 2, { status: "running", endedAt: null, failure: null })
      ]
    })

    expect(bannersOf(retrying, 0)).toEqual([
      expect.objectContaining({
        tone: "warn",
        title: "read labels is on attempt 2",
        text: "1 earlier attempt failed. The last: ForgeError: gitea answered 502"
      })
    ])
  })

  it("leaves a running step on its first attempt alone, and counts several failures", () => {
    const first = live(waiting, {
      events: [],
      steps: [running("read labels")],
      attempts: [attempt("read labels", 1, { status: "running", endedAt: null, failure: null })]
    })

    const third = live(waiting, {
      events: [],
      steps: [running("read labels")],
      attempts: [
        attempt("read labels", 1, {}),
        attempt("read labels", 2, {}),
        attempt("read labels", 3, { status: "running", endedAt: null, failure: null })
      ]
    })

    expect(bannersOf(first, 0)).toEqual([])
    expect(bannersOf(third, 0)[0]?.text).toContain("2 earlier attempts failed")
  })

  it("says when a restart cut a step off and it has not run again yet", () => {
    const cut = live(waiting, {
      events: [],
      steps: [],
      attempts: [
        attempt("agent", 1, {
          status: "interrupted",
          endedAt: null,
          failure: { tag: "Interrupted", message: "stopped", kind: "interrupt", detail: null, stack: null }
        })
      ]
    })

    expect(bannersOf(cut, 0)).toEqual([
      expect.objectContaining({ tone: "alarm", title: "A server restart cut off agent" })
    ])
  })
})
