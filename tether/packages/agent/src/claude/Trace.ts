import { Array, Option, String } from "effect"
import { type Event, partsOf } from "./Claude.ts"

export type Open = { readonly turn: Option.Option<string>; readonly tools: ReadonlyArray<string> }

export type Action =
  | {
      readonly _tag: "start"
      readonly key: string
      readonly name: string
      readonly parent: Option.Option<string>
      readonly attributes: Readonly<Record<string, unknown>>
    }
  | { readonly _tag: "end"; readonly key: string; readonly attributes: Readonly<Record<string, unknown>> }

export type Stepped = { readonly open: Open; readonly actions: ReadonlyArray<Action> }

export const initial: Open = { turn: Option.none(), tools: [] }

const turnKey = (message: string) => `turn:${message}`

const toolKey = (use: string) => `tool:${use}`

const end = (key: string, attributes: Readonly<Record<string, unknown>> = {}): Action => ({
  _tag: "end",
  key,
  attributes
})

const endTurn = (open: Open): ReadonlyArray<Action> =>
  Option.match(open.turn, { onNone: () => [], onSome: (key) => [end(key)] })

const assistant = (open: Open, event: Extract<Event, { readonly type: "assistant" }>): Stepped => {
  const key = turnKey(event.message.id)
  const same = Option.contains(open.turn, key)
  const turn: ReadonlyArray<Action> = same
    ? []
    : [
        ...endTurn(open),
        {
          _tag: "start",
          key,
          name: "claude.turn",
          parent: Option.none(),
          attributes: { "claude.message": event.message.id }
        }
      ]
  const uses = Array.flatMap(partsOf(event), (part) => (part.type === "tool_use" ? [part] : []))
  const tools: ReadonlyArray<Action> = Array.map(uses, (use) => ({
    _tag: "start",
    key: toolKey(use.id),
    name: `claude.tool ${use.name}`,
    parent: Option.some(key),
    attributes: { "tool.name": use.name, "tool.arguments": String.substring(0, 300)(JSON.stringify(use.input)) }
  }))
  return {
    open: { turn: Option.some(key), tools: [...open.tools, ...Array.map(uses, (use) => toolKey(use.id))] },
    actions: [...turn, ...tools]
  }
}

const user = (open: Open, event: Event): Stepped => {
  const results = Array.flatMap(partsOf(event), (part) =>
    part.type === "tool_result" && Array.contains(open.tools, toolKey(part.tool_use_id)) ? [part] : []
  )
  const done = Array.map(results, (result) => toolKey(result.tool_use_id))
  return {
    open: { ...open, tools: Array.filter(open.tools, (key) => !Array.contains(done, key)) },
    actions: Array.map(results, (result) =>
      end(toolKey(result.tool_use_id), { "tool.failed": result.is_error === true })
    )
  }
}

export const step = (open: Open, event: Event): Stepped => {
  if (event.type === "assistant") return assistant(open, event)
  if (event.type === "user") return user(open, event)
  return { open: { ...open, turn: Option.none() }, actions: endTurn(open) }
}

export const finish = (open: Open): ReadonlyArray<Action> => [
  ...Array.map(open.tools, (key) => end(key, { "claude.unfinished": true })),
  ...Option.match(open.turn, { onNone: () => [], onSome: (key) => [end(key, { "claude.unfinished": true })] })
]
