import type { AttemptView, EventView, RunDetail, StepView } from "@tether/client"
import { String } from "effect"
import { stateOf, stepStatus, transcriptOf, type Turn } from "../lib/view.ts"
import type { Execution, Group, Outage, Point, Try } from "./model.ts"

const isAgent = String.startsWith("agent")

const turnGroups = (step: StepView, turns: ReadonlyArray<Turn>): ReadonlyArray<Group> =>
  turns.flatMap((turn, index): ReadonlyArray<Group> => {
    if (turn.at <= 0) return []

    if (turn.role === "tool call") {
      const result = turns.slice(index + 1).find((later) => later.role === "tool result" && later.tool === turn.tool)

      return [
        {
          id: `${step.name} tool ${index}`,
          kind: "tool",
          name: turn.tool,
          start: turn.at,
          end: turn.at + Math.max(turn.ms, 1),
          status: result?.failed === true ? "failed" : "done",
          attempts: 1,
          tries: [],
          detail: turn.text,
          children: []
        }
      ]
    }

    if (turn.role !== "model turn") return []
    const said = turns.slice(index + 1).find((later) => later.role === "assistant" && later.at === turn.at)

    const calls = turns
      .slice(index + 1)
      .filter((later) => later.role === "tool call" && later.at === turn.at + turn.ms).length

    return [
      {
        id: `${step.name} model ${index}`,
        kind: "model",
        name:
          said !== undefined
            ? "model answers"
            : calls > 0
              ? `model calls ${calls} tool${calls === 1 ? "" : "s"}`
              : "model thinks",
        start: turn.at,
        end: turn.at + Math.max(turn.ms, 1),
        status: "done",
        attempts: 1,
        tries: [],
        detail: said?.text ?? turn.text,
        children: []
      }
    ]
  })

const triesOf = (step: StepView, attempts: ReadonlyArray<AttemptView>): ReadonlyArray<Try> =>
  attempts
    .filter((attempt) => attempt.step === step.name)
    .map((attempt) => ({ n: attempt.n, start: attempt.startedAt, end: attempt.endedAt, status: attempt.status }))

const stepGroup = (step: StepView, attempts: ReadonlyArray<AttemptView>): Group => ({
  id: `step ${step.name}`,
  kind: isAgent(step.name) ? "agent" : "activity",
  name: step.name,
  start: step.startedAt,
  end: step.status === "running" ? null : step.startedAt + step.ms,
  status: stepStatus(step),
  attempts: step.attempts,
  tries: triesOf(step, attempts),
  detail: step.detail,
  children: isAgent(step.name) ? turnGroups(step, transcriptOf(step)) : []
})

const closers = new Set(["message", "woke", "finished", "failed", "resumed", "waiting"])

const waitGroups = (events: ReadonlyArray<EventView>): ReadonlyArray<Group> =>
  events.flatMap((event, index): ReadonlyArray<Group> => {
    if (event.kind !== "waiting") return []
    const closer = events.slice(index + 1).find((later) => closers.has(later.kind))

    return [
      {
        id: `wait ${index}`,
        kind: "wait",
        name: String.includes("review")(event.detail) ? "await review" : "await reply",
        start: event.at,
        end: closer?.at ?? null,
        status: closer === undefined ? "waiting" : "done",
        attempts: 1,
        tries: [],
        detail: event.detail,
        children: []
      }
    ]
  })

const pointKind = (kind: string): Point["kind"] => {
  if (kind === "message") return "signal"

  if (kind === "woke") return "timer"

  return "note"
}

const points = (events: ReadonlyArray<EventView>): ReadonlyArray<Point> =>
  events
    .filter((event) => ["message", "woke", "pull request"].includes(event.kind))
    .map((event, index) => ({
      id: `${event.kind} ${index}`,
      at: event.at,
      kind: pointKind(event.kind),
      label: event.kind,
      detail: event.detail
    }))

const outages = (events: ReadonlyArray<EventView>): ReadonlyArray<Outage> =>
  events.flatMap((event, index): ReadonlyArray<Outage> => {
    if (event.kind !== "crash drill") return []
    const resumed = events.slice(index + 1).find((later) => later.kind === "resumed")

    return [{ id: `outage ${index}`, from: event.at, to: resumed?.at ?? null, label: "server killed" }]
  })

export const fromRun = (detail: RunDetail): Execution => ({
  id: detail.run.id,
  type: detail.run.workflow,
  status: stateOf(detail.run),
  start: detail.run.startedAt,
  end: detail.run.endedAt,
  groups: [...detail.steps.map((step) => stepGroup(step, detail.attempts)), ...waitGroups(detail.events)].toSorted(
    (a, b) => a.start - b.start
  ),
  points: points(detail.events),
  outages: outages(detail.events)
})
