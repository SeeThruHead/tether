import { describe, expect, it } from "@effect/vitest"
import type { RunDetail, StepView } from "@tether/api"
import { crashed, runs, waiting } from "../sample/sample.ts"
import {
  clock,
  costOf,
  date,
  duration,
  grafana,
  json,
  relations,
  runEnd,
  stateOf,
  stdoutOf,
  transcriptOf
} from "./view.ts"

const base = runs[1] ?? crashed.run

const step = (output: string | null): StepView => ({
  name: "agent",
  status: "done",
  ms: 1,
  detail: "",
  output,
  startedAt: 0,
  attempts: 1,
  traceId: null,
  spanId: null
})

describe("view helpers", () => {
  it("reads a run's state from its status and what it is doing", () => {
    expect(stateOf({ ...base, status: "done" })).toBe("done")
    expect(stateOf({ ...base, status: "failed" })).toBe("failed")
    expect(stateOf({ ...base, status: "running", latest: "waiting: for a reply" })).toBe("waiting")
    expect(stateOf({ ...base, status: "running", latest: null })).toBe("running")
  })

  it("says durations at the size that reads best", () => {
    expect([
      duration(-5),
      duration(250),
      duration(1500),
      duration(125_000),
      duration(7_380_000),
      duration(97_200_000)
    ]).toEqual(["0 ms", "250 ms", "1.5 s", "2m 5s", "2h 3m", "1d 3h"])
  })

  it("formats times and knows when a run ended", () => {
    expect(clock(0)).toMatch(/^\d\d:\d\d:\d\d$/)
    expect(date(0)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(runEnd({ ...base, endedAt: null }, 42)).toBe(42)
    expect(runEnd({ ...base, endedAt: 7 }, 42)).toBe(7)
  })

  it("reads step output safely: transcripts, stdout and cost", () => {
    expect(json(null)).toBeNull()
    expect(json("not json")).toBeNull()
    expect(
      transcriptOf(step('{"transcript":[{"role":"user","text":"hi","tool":"","failed":false,"at":3,"ms":0}]}'))
    ).toEqual([{ role: "user", text: "hi", tool: "", failed: false, at: 3, ms: 0 }])
    expect(transcriptOf(step('{"transcript":[{"failed":true}]}'))).toEqual([
      { role: "", text: "", tool: "", failed: true, at: 0, ms: 0 }
    ])
    expect(transcriptOf(step(null))).toEqual([])
    expect(stdoutOf(step('{"stdout":"13 pass"}'))).toBe("13 pass")
    expect([costOf(step('{"cost":0.01}')), costOf(step("{}"))]).toEqual([0.01, null])
  })

  it("reads an agent step's transcript and cost from under answer, where the server records them", () => {
    const answered = step(
      '{"_tag":"answered","answer":{"cost":1.5411,"transcript":[{"role":"user","text":"review","tool":"","failed":false,"at":3,"ms":0}]}}'
    )
    expect(costOf(answered)).toBe(1.5411)
    expect(transcriptOf(answered).map((turn) => turn.text)).toEqual(["review"])
    expect(costOf(step('{"_tag":"outOfTokens","detail":"limit","retryInMs":10}'))).toBeNull()
  })

  it("links a run to its pull requests, repository, chat thread and trace", () => {
    const links = relations(waiting)
    const placed: RunDetail = {
      ...crashed,
      input:
        '{"repo":"https://gitea.sthloc.vip/sth/acme-billing.git","place":{"platform":"slack","channel":"C0ENG","thread":"1.0"}}',
      events: [
        { at: 1, kind: "pull request", detail: "sth/acme-billing#2 https://gitea.sthloc.vip/sth/acme-billing/pulls/2" },
        { at: 2, kind: "pull request", detail: "sth/acme-billing#2 https://gitea.sthloc.vip/sth/acme-billing/pulls/2" },
        { at: 3, kind: "pull request", detail: "no link here" }
      ],
      traceId: ""
    }

    expect(links.map((link) => link.label)).toEqual(expect.arrayContaining([expect.stringMatching(/^trace /)]))
    expect(relations(placed)).toEqual([
      { label: "pull request sth/acme-billing#2", href: "https://gitea.sthloc.vip/sth/acme-billing/pulls/2" },
      { label: "repository", href: "https://gitea.sthloc.vip/sth/acme-billing" },
      { label: "slack thread C0ENG/1.0", href: "http://localhost:7800" }
    ])
    expect(relations({ ...placed, input: '{"repo":"acme"}', events: [], traceId: null })).toEqual([])
    expect(grafana("abc")).toContain(encodeURIComponent('"query":"abc"'))
  })
})
