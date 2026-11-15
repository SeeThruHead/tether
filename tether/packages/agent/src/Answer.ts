export type ToolCall = {
  readonly name: string
  readonly arguments: string
  readonly failed: boolean
}

export type Turn = {
  readonly role: "user" | "assistant" | "tool call" | "tool result" | "model turn"
  readonly text: string
  readonly tool: string
  readonly failed: boolean
  readonly at: number
  readonly ms: number
}

export type Answer = {
  readonly text: string
  readonly transcript: ReadonlyArray<Turn>
  readonly decision: unknown
  readonly tools: ReadonlyArray<ToolCall>
  readonly turns: number
  readonly tokens: { readonly input: number; readonly output: number; readonly cached: number }
  readonly cost: number
}
