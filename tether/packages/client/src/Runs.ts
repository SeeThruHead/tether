import { Schema } from "effect"
import * as Endpoint from "./Endpoint.ts"

export class RunFailed extends Schema.TaggedError<RunFailed, { readonly brand: unique symbol }>()("RunFailed", {
  step: Schema.String,
  detail: Schema.String
}) {
  override get message() {
    return `${this.step} failed: ${this.detail}`
  }
}

export const Step = Schema.Struct({
  name: Schema.String,
  ms: Schema.Finite,
  detail: Schema.String
})

export type Step = typeof Step.Type

export const Usage = Schema.Struct({
  model: Schema.String,
  turns: Schema.Finite,
  toolCalls: Schema.Finite,
  inputTokens: Schema.Finite,
  outputTokens: Schema.Finite,
  cachedTokens: Schema.Finite,
  costUsd: Schema.Finite
})

export type Usage = typeof Usage.Type

export const InspectInput = Schema.Struct({ requestId: Schema.String, repo: Schema.String })

export const InspectResult = Schema.Struct({
  box: Schema.String,
  steps: Schema.Array(Step),
  files: Schema.Finite,
  lines: Schema.Finite,
  lastCommit: Schema.String,
  testsPassed: Schema.Boolean,
  testOutput: Schema.String
})

export const AskInput = Schema.Struct({
  requestId: Schema.String,
  repo: Schema.optionalKey(Schema.String),
  prompt: Schema.String,
  model: Schema.String
})

export const AskResult = Schema.Struct({
  box: Schema.String,
  steps: Schema.Array(Step),
  answer: Schema.String,
  usage: Usage
})

export const LabelInput = Schema.Struct({
  requestId: Schema.String,
  forge: Schema.optionalKey(Schema.Literals(["gitea", "github"])),
  owner: Schema.String,
  repo: Schema.String,
  number: Schema.Finite,
  model: Schema.String
})

export const LabelResult = Schema.Struct({
  box: Schema.String,
  steps: Schema.Array(Step),
  labels: Schema.Array(Schema.String),
  reason: Schema.String,
  usage: Usage
})

export const ChangeInput = Schema.Struct({
  requestId: Schema.String,
  owner: Schema.String,
  repo: Schema.String,
  request: Schema.String,
  model: Schema.String,
  checkInSeconds: Schema.Finite
})

export const ReviewInput = Schema.Struct({
  requestId: Schema.String,
  owner: Schema.String,
  repo: Schema.String,
  model: Schema.String,
  checkInSeconds: Schema.Finite
})

export const Started = Schema.Struct({ runId: Schema.String })

export const Inspect = Endpoint.call("inspect", {
  description: "Clone a repository into a fresh box, count its files and run its tests, with no model.",
  payload: InspectInput,
  success: InspectResult,
  error: RunFailed
})

export const Ask = Endpoint.call("ask", {
  description: "Ask an agent working in a box, on a repository when one is given, and get its answer.",
  payload: AskInput,
  success: AskResult,
  error: RunFailed
})

export const Label = Endpoint.call("label", {
  description: "Have an agent read a pull request and choose its labels, which tether then applies.",
  payload: LabelInput,
  success: LabelResult,
  error: RunFailed
})

export const Change = Endpoint.call("change", {
  description:
    "Start a Change run: an agent makes the change in a box, opens a pull request and answers its review comments until it is merged or closed.",
  payload: ChangeInput,
  success: Started,
  error: Schema.Never
})

export const Review = Endpoint.call("review", {
  description:
    "Start a Review run of a repository: its checks, an architecture review against its AGENTS.md, small safe fixes and a pull request.",
  payload: ReviewInput,
  success: Started,
  error: Schema.Never
})

export const CancelInput = Schema.Struct({ runId: Schema.NonEmptyString, reason: Schema.NonEmptyString })

export const Cancelled = Schema.Struct({ runId: Schema.String, workflow: Schema.String })

export const Cancel = Endpoint.call("cancel", {
  description:
    "Cancel a run that is still going: its workflow is interrupted, its box removed, and it ends as cancelled with the reason given.",
  payload: CancelInput,
  success: Cancelled,
  error: RunFailed
})

export class Runs extends Endpoint.group(Inspect, Ask, Label, Change, Review, Cancel) {}

export const RunTools = Endpoint.toolkit(Inspect, Ask, Label, Change, Review, Cancel)
