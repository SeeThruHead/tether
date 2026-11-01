import { Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"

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

export class Runs extends RpcGroup.make(
  Rpc.make("inspect", { payload: InspectInput, success: InspectResult, error: RunFailed }),
  Rpc.make("ask", { payload: AskInput, success: AskResult, error: RunFailed }),
  Rpc.make("label", { payload: LabelInput, success: LabelResult, error: RunFailed }),
  Rpc.make("change", { payload: ChangeInput, success: Started }),
  Rpc.make("review", { payload: ReviewInput, success: Started })
) {}
