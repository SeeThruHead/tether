import { Schema } from "effect"

export const ToolCall = Schema.Struct({ name: Schema.String, arguments: Schema.String, failed: Schema.Boolean })
export type ToolCall = typeof ToolCall.Type

export const Turn = Schema.Struct({
  role: Schema.Literals(["user", "assistant", "tool call", "tool result", "model turn"]),
  text: Schema.String,
  tool: Schema.String,
  failed: Schema.Boolean,
  at: Schema.Finite,
  ms: Schema.Finite
})
export type Turn = typeof Turn.Type

export const Answer = Schema.Struct({
  text: Schema.String,
  transcript: Schema.Array(Turn),
  decision: Schema.Unknown,
  tools: Schema.Array(ToolCall),
  turns: Schema.Finite,
  tokens: Schema.Struct({ input: Schema.Finite, output: Schema.Finite, cached: Schema.Finite }),
  cost: Schema.Finite
})
export type Answer = typeof Answer.Type
