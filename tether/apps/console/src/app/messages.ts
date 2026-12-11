import { RunDetail, RunSummary } from "@tether/client"
import { Schema } from "effect"
import { defineMessageUnion } from "foldkit/message"
import { Filter, HistoryView, Since, Tab } from "./model.ts"

export const Message = defineMessageUnion({
  Navigated: { hash: Schema.String },
  Opened: { id: Schema.String },
  CompletedPushRunUrl: {},
  Typed: { text: Schema.String },
  Searched: { query: Schema.String },
  Filtered: { filter: Filter },
  PickedWorkflow: { workflow: Schema.String },
  PickedSince: { since: Since },
  GotRuns: { runs: Schema.Array(RunSummary) },
  GotRun: { detail: Schema.NullOr(RunDetail) },
  TogglePaused: {},
  PickedTab: { tab: Tab },
  ToggledIdle: {},
  ToggledOrder: {},
  PickedKind: { kind: Schema.String },
  Ticked: { now: Schema.Finite },
  ToggledGroup: { id: Schema.String },
  SelectedGroup: { id: Schema.String },
  PickedHistoryView: { view: HistoryView },
  OpenedEvent: { n: Schema.Finite },
  ToggledLaneOrder: {},
  CopiedText: { text: Schema.String },
  CompletedCopyText: {}
})

export type Message = typeof Message.Type
