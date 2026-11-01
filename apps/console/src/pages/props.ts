import type { RunDetail, RunSummary } from "@tether/api"
import type { Filter } from "../app/model.ts"
import { duration, runEnd, stateOf } from "../lib/view.ts"

export const filters: ReadonlyArray<Filter> = ["all", "running", "waiting", "done", "failed"]

export const counts = (runs: ReadonlyArray<RunSummary>): Readonly<Record<Filter, number>> => ({
  all: runs.length,
  running: runs.filter((run) => stateOf(run) === "running").length,
  waiting: runs.filter((run) => stateOf(run) === "waiting").length,
  done: runs.filter((run) => stateOf(run) === "done").length,
  failed: runs.filter((run) => stateOf(run) === "failed").length
})

export const workflows = (runs: ReadonlyArray<RunSummary>): ReadonlyArray<string> => [
  "all",
  ...new Set(runs.map((run) => run.workflow))
]

export const shown = (runs: ReadonlyArray<RunSummary>, filter: Filter, workflow: string): ReadonlyArray<RunSummary> =>
  runs.filter(
    (run) => (filter === "all" || stateOf(run) === filter) && (workflow === "all" || run.workflow === workflow)
  )

export const nowOrResult = (run: RunSummary): string => {
  const state = stateOf(run)
  return state === "running" || state === "waiting" ? (run.latest ?? "") : run.summary
}

export const took = (run: RunSummary, now: number): string => duration(runEnd(run, now) - run.startedAt)

export type HistoryRow = { readonly at: number; readonly kind: string; readonly detail: string }

export const history = (detail: RunDetail, newestFirst: boolean): ReadonlyArray<HistoryRow> =>
  [
    ...detail.events.map((event) => ({ at: event.at, kind: event.kind, detail: event.detail })),
    ...detail.steps.flatMap((step) => [
      { at: step.startedAt, kind: "step started", detail: step.name },
      ...(step.status === "running"
        ? []
        : [{ at: step.startedAt + step.ms, kind: `step ${step.status}`, detail: `${step.name}: ${step.detail}` }])
    ])
  ].toSorted((a, b) => (newestFirst ? b.at - a.at : a.at - b.at))

export const historyTone = (kind: string): "neutral" | "alarm" | "ok" | "warn" | "signal" | "quiet" => {
  if (["crash drill", "resumed", "failed", "step failed"].includes(kind)) return "alarm"
  if (["step done", "finished"].includes(kind)) return "ok"
  if (["waiting", "woke"].includes(kind)) return "warn"
  if (kind === "message") return "signal"
  if (kind === "step started") return "quiet"
  return "neutral"
}

export const historyTint = (kind: string): string | undefined => {
  if (["crash drill", "resumed", "failed", "step failed"].includes(kind)) return "#FDECEC"
  if (kind === "waiting") return "#FFF9E8"
  if (kind === "message") return "#EEF8EE"
  return undefined
}
