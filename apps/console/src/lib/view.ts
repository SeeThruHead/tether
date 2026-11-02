import type { RunDetail, RunSummary, StepView } from "@tether/api"
import { Array, DateTime, Option, Predicate, Schema, String } from "effect"

export type State = "running" | "waiting" | "done" | "failed"

export const stateOf = (run: RunSummary): State => {
  if (run.status === "done") return "done"
  if (run.status === "failed") return "failed"
  if (String.startsWith("waiting")(run.latest ?? "")) return "waiting"

  return "running"
}

export const duration = (ms: number): string => {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ${Math.round((ms % 3_600_000) / 60_000)}m`

  return `${Math.floor(ms / 86_400_000)}d ${Math.round((ms % 86_400_000) / 3_600_000)}h`
}

export const clock = (at: number): string =>
  DateTime.formatLocal(DateTime.makeUnsafe(at), {
    locale: "en-GB",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  })

export const date = (at: number): string =>
  DateTime.formatLocal(DateTime.makeUnsafe(at), {
    locale: "sv-SE",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  })

export const runEnd = (run: RunSummary, now: number): number => run.endedAt ?? now

export type Turn = {
  readonly role: string
  readonly text: string
  readonly tool: string
  readonly failed: boolean
  readonly at: number
  readonly ms: number
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export const json = (text: string | null): unknown => (text === null ? null : Option.getOrNull(decodeJson(text)))

const field = (value: unknown, key: string): unknown =>
  Predicate.isObject(value) && key in value ? value[key] : undefined

const text = (value: unknown): string => (Predicate.isString(value) ? value : "")

const number = (value: unknown): number => (Predicate.isNumber(value) ? value : 0)

const agentOutput = (step: StepView): unknown => {
  const output = json(step.output)
  return field(output, "_tag") === "answered" ? field(output, "answer") : output
}

export const transcriptOf = (step: StepView): ReadonlyArray<Turn> => {
  const turns = field(agentOutput(step), "transcript")
  return Array.isArray(turns)
    ? turns.map((turn) => ({
        role: text(field(turn, "role")),
        text: text(field(turn, "text")),
        tool: text(field(turn, "tool")),
        failed: field(turn, "failed") === true,
        at: number(field(turn, "at")),
        ms: number(field(turn, "ms"))
      }))
    : []
}

export const stdoutOf = (step: StepView): string => text(field(json(step.output), "stdout"))

export type StepStatus = "running" | "done" | "accepted" | "failed"

export const stepStatus = (step: StepView): StepStatus => {
  if (step.status === "running") return "running"
  if (step.status === "failed") return "failed"
  if (step.status === "accepted") return "accepted"
  return "done"
}

export const costOf = (step: StepView): number | null => {
  const cost = field(agentOutput(step), "cost")
  return Predicate.isNumber(cost) ? cost : null
}

export type Link = { readonly label: string; readonly href: string }

const pullRequestLinks = (detail: RunDetail): ReadonlyArray<Link> =>
  Array.dedupeWith(
    detail.events.flatMap((event) => {
      if (event.kind !== "pull request") return []
      const parts = String.split(" ")(event.detail)
      const href = parts.find(String.startsWith("http"))
      return href === undefined ? [] : [{ label: `pull request ${Array.headNonEmpty(parts)}`, href }]
    }),
    (a, b) => a.href === b.href
  )

export const relations = (detail: RunDetail): ReadonlyArray<Link> => {
  const input = json(detail.input)
  const repo = text(field(input, "repo"))
  const place = field(input, "place")
  return [
    ...pullRequestLinks(detail),
    ...(String.startsWith("http")(repo) ? [{ label: "repository", href: String.replace(/\.git$/, "")(repo) }] : []),
    ...(place === undefined
      ? []
      : [
          {
            label: `${text(field(place, "platform"))} thread ${text(field(place, "channel"))}/${text(field(place, "thread"))}`,
            href: "http://localhost:7800"
          }
        ]),
    ...(detail.traceId === null || detail.traceId === ""
      ? []
      : [{ label: `trace ${String.slice(0, 12)(detail.traceId)}`, href: grafana(detail.traceId) }])
  ]
}

export const grafana = (traceId: string): string =>
  `http://localhost:3300/explore?schemaVersion=1&panes=${encodeURIComponent(
    JSON.stringify({
      a: {
        datasource: "tempo",
        queries: [{ refId: "A", datasource: { type: "tempo", uid: "tempo" }, queryType: "traceql", query: traceId }],
        range: { from: "now-7d", to: "now" }
      }
    })
  )}`
