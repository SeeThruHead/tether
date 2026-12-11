import { RunDetail, RunSummary } from "@tether/client"
import { Schema } from "effect"

export const Route = Schema.Union([
  Schema.TaggedStruct("Runs", {}),
  Schema.TaggedStruct("Run", { id: Schema.String })
]).pipe(Schema.toTaggedUnion("_tag"))

export type Route = typeof Route.Type

export const Filter = Schema.Literals(["all", "running", "waiting", "done", "failed"])

export type Filter = typeof Filter.Type

export const Tab = Schema.Literals(["timeline", "steps", "history", "agent", "related", "json"])

export type Tab = typeof Tab.Type

export const Since = Schema.Literals(["all time", "today", "last hour"])

export type Since = typeof Since.Type

export const HistoryView = Schema.Literals(["events", "steps", "json"])

export type HistoryView = typeof HistoryView.Type

export const Model = Schema.Struct({
  route: Route,
  typed: Schema.String,
  query: Schema.String,
  filter: Filter,
  workflow: Schema.String,
  since: Since,
  runs: Schema.NullOr(Schema.Array(RunSummary)),
  detail: Schema.NullOr(RunDetail),
  loaded: Schema.Boolean,
  paused: Schema.Boolean,
  tab: Tab,
  hideIdle: Schema.Boolean,
  newestFirst: Schema.Boolean,
  eventKind: Schema.String,
  expanded: Schema.Array(Schema.String),
  selected: Schema.NullOr(Schema.String),
  historyView: HistoryView,
  openEvent: Schema.NullOr(Schema.Finite),
  lanesNewestFirst: Schema.Boolean,
  now: Schema.Finite
})

export type Model = typeof Model.Type

export const routeOf = (hash: string): Route => {
  const id = /^#\/runs\/([0-9a-f]+)/.exec(hash)?.[1]

  return id === undefined ? Route.cases.Runs.make({}) : Route.cases.Run.make({ id })
}

export const runIdOf: (route: Route) => string | null = Route.match({ Runs: () => null, Run: (run) => run.id })

export const initial = (hash: string, now: number): Model => ({
  route: routeOf(hash),
  typed: "",
  query: "",
  filter: "all",
  workflow: "all",
  since: "all time",
  runs: null,
  detail: null,
  loaded: false,
  paused: false,
  tab: "timeline",
  hideIdle: true,
  newestFirst: true,
  eventKind: "all",
  expanded: [],
  selected: null,
  historyView: "events",
  openEvent: null,
  lanesNewestFirst: false,
  now
})
