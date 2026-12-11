import { describe, expect, it } from "@effect/vitest"
import type { RunDetail, StepView } from "@tether/client"
import { String } from "effect"
import { crashed, failed, runs, waiting } from "../sample/sample.fixtures.ts"
import { layout, type LayoutOptions, scaleOf, segmentsOf } from "./layout.ts"
import type { Execution, Group } from "./model.ts"
import { fromRun } from "./tether.ts"

const step = (overrides: Partial<StepView> & { readonly name: string }): StepView => ({
  status: "done",
  ms: 100,
  detail: "",
  output: null,
  startedAt: 1000,
  attempts: 1,
  traceId: null,
  spanId: null,
  ...overrides
})

const detail = (overrides: Partial<RunDetail>): RunDetail => ({
  run: runs[1] ?? crashed.run,
  input: "{}",
  output: null,
  error: null,
  traceId: null,
  steps: [],
  attempts: [],
  events: [],
  ...overrides
})

const options: LayoutOptions<string> = {
  now: 0,
  hideIdle: false,
  newestFirst: false,
  expanded: [],
  selected: null,
  onSelect: (id) => `select ${id}`,
  onToggle: (id) => `toggle ${id}`,
  detail: () => []
}

const group = (overrides: Partial<Group> & { readonly id: string }): Group => ({
  kind: "activity",
  name: overrides.id,
  start: 0,
  end: 10,
  status: "done",
  attempts: 1,
  tries: [],
  detail: "",
  children: [],
  ...overrides
})

const execution = (overrides: Partial<Execution>): Execution => ({
  id: "e",
  type: "Probe",
  status: "done",
  start: 0,
  end: 100,
  groups: [],
  points: [],
  outages: [],
  ...overrides
})

const labelsAt = (end: number) =>
  layout(execution({ end, groups: [group({ id: "g", start: 0, end })] }), options).lines.map((line) => line.label)

describe("reading a tether run as an execution", () => {
  it("turns steps into activities and agents, the agent's transcript into model and tool groups, and crashes into outages", () => {
    const found = fromRun(crashed)
    const agent = found.groups.find((item) => item.kind === "agent")

    expect(found.type).toBe("Triage")
    expect(found.outages).toEqual([expect.objectContaining({ label: "server killed", to: expect.any(Number) })])
    expect(agent?.attempts).toBe(2)
    expect(agent?.children.map((child) => child.kind)).toEqual(expect.arrayContaining(["model", "tool"]))
    expect(agent?.children.map((child) => child.name)).toEqual(
      expect.arrayContaining(["model calls 1 tool", "model thinks", "bash", "edit", "read"])
    )
    expect(agent?.children.find((child) => child.name === "bash")?.status).toBe("failed")
  })

  it("draws waits until whatever ended them, marks messages, timers and pull requests, and keeps an open wait waiting", () => {
    const found = fromRun(waiting)
    const waits = found.groups.filter((item) => item.kind === "wait")

    expect(waits.map((wait) => wait.name)).toEqual(["await review", "await review"])
    expect(waits.every((wait) => wait.status === "done")).toBe(true)
    expect(found.points.map((point) => point.kind)).toEqual(expect.arrayContaining(["signal", "note"]))
    expect(found.groups.some((item) => item.status === "running" && item.end === null)).toBe(true)
  })

  it("names model turns by what they did, skips turns without a time, and leaves a crash with no resume open", () => {
    const transcript = JSON.stringify({
      transcript: [
        { role: "user", text: "go", tool: "", failed: false, at: 0, ms: 0 },
        { role: "model turn", text: "", tool: "", failed: false, at: 10, ms: 5 },
        { role: "tool call", text: "{}", tool: "read", failed: false, at: 15, ms: 0 },
        { role: "tool call", text: "{}", tool: "bash", failed: false, at: 15, ms: 2 },
        { role: "tool result", text: "ok", tool: "read", failed: false, at: 16, ms: 0 },
        { role: "model turn", text: "hmm", tool: "", failed: false, at: 20, ms: 3 },
        { role: "model turn", text: "", tool: "", failed: false, at: 30, ms: 3 },
        { role: "assistant", text: "all done", tool: "", failed: false, at: 30, ms: 3 }
      ]
    })

    const found = fromRun(
      detail({
        steps: [step({ name: "agent", output: transcript }), step({ name: "clone", status: "failed" })],
        events: [
          { at: 5, kind: "crash drill", detail: "killed" },
          { at: 6, kind: "waiting", detail: "turn 1: for a reply" },
          { at: 7, kind: "woke", detail: "check-in" },
          { at: 8, kind: "waiting", detail: "round 2: for review" }
        ]
      })
    )

    const agent = found.groups.find((item) => item.kind === "agent")

    expect(agent?.children.map((child) => child.name)).toEqual([
      "model calls 2 tools",
      "read",
      "bash",
      "model thinks",
      "model answers"
    ])
    expect(agent?.children.find((child) => child.name === "bash")?.status).toBe("done")
    expect(found.groups.find((item) => item.name === "clone")?.status).toBe("failed")
    expect(
      found.groups.filter((item) => item.kind === "wait").map((wait) => [wait.name, wait.status, wait.end])
    ).toEqual([
      ["await reply", "done", 7],
      ["await review", "waiting", null]
    ])
    expect(
      layout({ ...found, end: null }, { ...options, now: 50 }).rows.some((row) =>
        String.endsWith("· waiting")(row.note)
      )
    ).toBe(true)
    expect(found.points.map((point) => point.kind)).toEqual(["timer"])
    expect(found.outages[0]?.to).toBeNull()
  })
})

describe("laying an execution out on a timeline", () => {
  it("places every group on one scale, labels the edges, and shows each retry", () => {
    const props = layout(fromRun(crashed), { ...options, now: crashed.run.endedAt ?? 0 })

    expect(props.rows.length).toBe(crashed.steps.length)
    expect(props.rows.every((row) => row.left >= 0 && row.left + row.width <= 1.0001)).toBe(true)
    expect(props.rows.find((row) => row.label === "agent")?.retries).toBe(2)
    expect(props.rows.find((row) => row.label === "agent")?.toggle?.count).toBeGreaterThan(0)
    expect(props.bands[0]?.label).toMatch(/^server killed · .* down$/)
    expect(props.endLabel).not.toBe("now")
    expect(props.lines.length).toBeGreaterThan(0)
  })

  it("opens an agent into its turns, newest first, and shows a selected group's detail under its last row", () => {
    const run = fromRun(crashed)

    const open = layout(run, {
      ...options,
      now: crashed.run.endedAt ?? 0,
      newestFirst: true,
      expanded: ["step agent"],
      selected: "step agent",
      detail: () => []
    })

    const agentRow = open.rows.findIndex((row) => row.key === "step agent")
    const children = open.rows.filter((row) => row.depth === 1)
    const plain = layout(run, { ...options, selected: "step clone", detail: () => [] })
    const closed = layout(run, { ...options, selected: "step agent", detail: () => [] })

    expect(open.rows[0]?.key).toBe("step close box")
    expect(children.length).toBeGreaterThan(0)
    expect(open.rows[agentRow]?.detail).toBeUndefined()
    expect(children.at(-1)?.detail).toEqual([])
    expect(open.rows[agentRow]?.toggle?.expanded).toBe(true)
    expect(plain.rows.find((row) => row.key === "step clone")?.detail).toEqual([])
    expect(closed.rows.find((row) => row.key === "step agent")?.detail).toEqual([])
    expect(layout(run, { ...options, expanded: ["step agent"] }).rows.length).toBe(open.rows.length)
  })

  it("squeezes long idle stretches into bands when asked, and says how long things have been running or waiting", () => {
    const run = fromRun(waiting)
    const shown = layout(run, { ...options, now: waiting.run.startedAt + 44 * 60_000 })
    const squeezed = layout(run, { ...options, now: waiting.run.startedAt + 44 * 60_000, hideIdle: true })

    expect(shown.bands.filter((band) => band.tone === "idle")).toEqual([])
    expect(squeezed.bands.some((band) => band.tone === "idle" && String.startsWith("idle ")(band.label))).toBe(true)
    expect(squeezed.endLabel).toBe("now")
    expect(squeezed.rows.some((row) => String.endsWith("· running")(row.note))).toBe(true)
    expect(squeezed.run.status).toBe("waiting")
  })

  it("puts labels inside long bars, left of bars near the end, and right of the rest; marks points on the scale", () => {
    const props = layout(
      execution({
        status: "failed",
        groups: [
          group({ id: "timer", kind: "timer", start: 60, end: 70 }),
          group({ id: "long", start: 0, end: 95 }),
          group({ id: "late", start: 85, end: 99 }),
          group({ id: "early", start: 1, end: 2 })
        ],
        points: [{ id: "p", at: 50, kind: "signal", label: "message", detail: "hi" }],
        outages: [{ id: "o", from: 40, to: null, label: "server killed" }]
      }),
      options
    )

    expect(props.rows.find((row) => row.key === "long")).toMatchObject({ labelLeft: true, labelInside: true })
    expect(props.rows.find((row) => row.key === "late")).toMatchObject({ labelLeft: true, labelInside: false })
    expect(props.rows.find((row) => row.key === "early")).toMatchObject({ labelLeft: false })
    expect(props.points[0]?.left).toBeCloseTo(0.5)
    expect(props.rows.find((row) => row.key === "timer")?.tone).toBe("wait")
    expect(props.bands[0]?.width).toBeCloseTo(0.6)
    expect(props.run.status).toBe("failed")
  })

  it("counts the scale in seconds, minutes, hours and days", () => {
    expect(labelsAt(30_000)).toContain("+10s")
    expect(labelsAt(30 * 60_000)).toContain("+10m")
    expect(labelsAt(5 * 3_600_000)).toContain("+1h")
    expect(labelsAt(3 * 3_600_000 + 1_800_000)).toContain("+1h 30m")
    expect(labelsAt(4 * 86_400_000)).toContain("+1d")
    expect(labelsAt(40 * 86_400_000)).toContain("+1d")
  })

  it("merges overlapping work into busy stretches and maps any time onto the scale", () => {
    const parts = segmentsOf(
      [
        group({ id: "a", start: 0, end: 10 }),
        group({ id: "b", start: 5, end: 20 }),
        group({ id: "w", kind: "wait", start: 20, end: 400_000 }),
        group({ id: "c", start: 400_000, end: null })
      ],
      0,
      500_000
    )

    const x = scaleOf(parts, true)

    expect(parts.map((part) => part.idle)).toEqual([false, true, false])
    expect(x(-5)).toBe(0)
    expect(x(900_000)).toBe(1)
    expect(x(20)).toBeGreaterThan(0)
    expect(scaleOf([{ start: 5, end: 5, idle: false }], false)(5)).toBe(0)
  })

  it("lays out a failed run from the sample", () => {
    expect(layout(fromRun(failed), options).run.status).toBe("failed")
  })

  it("draws each attempt of a retried step as its own segment, with the wait between them, and a lone attempt as one bar", () => {
    const rows = layout(fromRun(failed), { ...options, now: failed.run.endedAt ?? 0 }).rows
    const segments = (key: string) => rows.find((row) => row.key === key)?.segments?.map((segment) => segment.kind)

    expect(segments("step open box")).toEqual(["failed", "gap", "done"])
    expect(segments("step agent")).toEqual(["interrupted", "failed"])
    expect(segments("step read issue")).toEqual([])

    const live = layout(
      execution({
        end: null,
        groups: [
          group({
            id: "g",
            start: 0,
            end: null,
            status: "running",
            tries: [
              { n: 1, start: 0, end: 10, status: "failed" },
              { n: 2, start: 20, end: null, status: "running" }
            ]
          })
        ]
      }),
      { ...options, now: 100 }
    ).rows[0]?.segments

    expect(live?.map((segment) => segment.kind)).toEqual(["failed", "gap", "running"])
    expect(live?.at(-1)?.left).toBeCloseTo(0.2)
    expect(live?.at(-1)?.width).toBeCloseTo(0.8)
  })
})
