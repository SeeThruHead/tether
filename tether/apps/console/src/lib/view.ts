import type { RunDetail, RunSummary, StepView } from "@tether/client"
import { Array, DateTime, Option, Schema, String } from "effect"

export type State = "running" | "waiting" | "done" | "failed"

export const stateOf = (run: RunSummary): State => {
  if (run.status === "done") return "done"

  if (run.status === "failed") return "failed"

  if (run.status === "cancelled") return "failed"

  if (String.startsWith("waiting")(run.latest ?? "")) return "waiting"

  return "running"
}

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

const RecordedTurn = Schema.Struct({
  role: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  tool: Schema.optionalKey(Schema.String),
  failed: Schema.optionalKey(Schema.Boolean),
  at: Schema.optionalKey(Schema.Finite),
  ms: Schema.optionalKey(Schema.Finite)
})

const AgentOutput = Schema.Struct({
  transcript: Schema.optionalKey(Schema.Array(RecordedTurn)),
  cost: Schema.optionalKey(Schema.Finite)
})

const Answered = Schema.TaggedStruct("answered", { answer: AgentOutput })

const agentOutputOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([Answered, AgentOutput])))

const stdoutOutputOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ stdout: Schema.String })))

const agentOutput = (step: StepView): typeof AgentOutput.Type =>
  Option.match(agentOutputOf(step.output), {
    onNone: () => ({}),
    onSome: (output) => (Schema.is(Answered)(output) ? output.answer : output)
  })

const turnOf = (turn: typeof RecordedTurn.Type): Turn => ({
  role: turn.role ?? "",
  text: turn.text ?? "",
  tool: turn.tool ?? "",
  failed: turn.failed ?? false,
  at: turn.at ?? 0,
  ms: turn.ms ?? 0
})

export const transcriptOf = (step: StepView): ReadonlyArray<Turn> =>
  Array.map(agentOutput(step).transcript ?? [], turnOf)

export const stdoutOf = (step: StepView): string =>
  Option.match(stdoutOutputOf(step.output), { onNone: () => "", onSome: (output) => output.stdout })

export type StepStatus = "running" | "done" | "accepted" | "failed"

export const stepStatus = (step: StepView): StepStatus => {
  if (step.status === "running") return "running"

  if (step.status === "failed") return "failed"

  if (step.status === "accepted") return "accepted"

  return "done"
}

export const costOf = (step: StepView): number | null => agentOutput(step).cost ?? null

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

const Place = Schema.Struct({
  platform: Schema.optionalKey(Schema.String),
  channel: Schema.optionalKey(Schema.String),
  thread: Schema.optionalKey(Schema.String)
})

const RunInput = Schema.Struct({ repo: Schema.optionalKey(Schema.String), place: Schema.optionalKey(Place) })

const runInputOf = Schema.decodeUnknownOption(Schema.fromJsonString(RunInput))

const placeLinks = (place: typeof Place.Type | undefined): ReadonlyArray<Link> =>
  place === undefined
    ? []
    : [
        {
          label: `${place.platform ?? ""} thread ${place.channel ?? ""}/${place.thread ?? ""}`,
          href: "http://localhost:7800"
        }
      ]

export const relations = (detail: RunDetail): ReadonlyArray<Link> => {
  const input: typeof RunInput.Type = Option.getOrElse(runInputOf(detail.input), () => ({}))
  const repo = input.repo ?? ""

  return [
    ...pullRequestLinks(detail),
    ...(String.startsWith("http")(repo) ? [{ label: "repository", href: String.replace(/\.git$/, "")(repo) }] : []),
    ...placeLinks(input.place),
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
