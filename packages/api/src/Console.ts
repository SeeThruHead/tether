import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

export const RunSummary = Schema.Struct({
  id: Schema.String,
  workflow: Schema.String,
  trigger: Schema.String,
  status: Schema.String,
  startedAt: Schema.Finite,
  endedAt: Schema.NullOr(Schema.Finite),
  steps: Schema.Finite,
  cost: Schema.NullOr(Schema.Finite),
  resumes: Schema.Finite,
  latest: Schema.NullOr(Schema.String),
  summary: Schema.String
})
export type RunSummary = typeof RunSummary.Type

export const StepView = Schema.Struct({
  name: Schema.String,
  status: Schema.String,
  ms: Schema.Finite,
  detail: Schema.String,
  output: Schema.NullOr(Schema.String),
  startedAt: Schema.Finite,
  attempts: Schema.Finite,
  traceId: Schema.NullOr(Schema.String),
  spanId: Schema.NullOr(Schema.String)
})
export type StepView = typeof StepView.Type

export const EventView = Schema.Struct({ at: Schema.Finite, kind: Schema.String, detail: Schema.String })
export type EventView = typeof EventView.Type

export const RunDetail = Schema.Struct({
  run: RunSummary,
  input: Schema.String,
  output: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  traceId: Schema.NullOr(Schema.String),
  steps: Schema.Array(StepView),
  events: Schema.Array(EventView)
})
export type RunDetail = typeof RunDetail.Type

export class ConsoleRpcs extends RpcGroup.make(
  Rpc.make("watchRuns", { payload: { query: Schema.String }, success: Schema.Array(RunSummary), stream: true }),
  Rpc.make("watchRun", { payload: { id: Schema.String }, success: Schema.NullOr(RunDetail), stream: true })
) {}
