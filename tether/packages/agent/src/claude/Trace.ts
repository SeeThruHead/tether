import { Array, Data, Option, Schema, String } from "effect"
import { type Event, partsOf } from "./Claude.ts"

export const SpanKey = Schema.String.pipe(Schema.brand("SpanKey"))

export type SpanKey = typeof SpanKey.Type

export type Open = { readonly turn: Option.Option<SpanKey>; readonly tools: ReadonlyArray<SpanKey> }

export type Attributes = Readonly<Record<string, string | boolean>>

export type Action = Data.TaggedEnum<{
  start: {
    readonly key: SpanKey
    readonly name: string
    readonly parent: Option.Option<SpanKey>
    readonly attributes: Attributes
  }
  end: { readonly key: SpanKey; readonly attributes: Attributes }
}>

export const Action = Data.taggedEnum<Action>()

export type Stepped = { readonly open: Open; readonly actions: ReadonlyArray<Action> }

export const initial: Open = { turn: Option.none(), tools: [] }

const turnKey = (message: string) => SpanKey.make(`turn:${message}`)

const toolKey = (use: string) => SpanKey.make(`tool:${use}`)

const end = (key: SpanKey, attributes: Attributes = {}): Action => Action.end({ key, attributes })

const endTurn = (open: Open): ReadonlyArray<Action> =>
  Option.match(open.turn, { onNone: () => [], onSome: (key) => [end(key)] })

const assistant = (open: Open, event: Extract<Event, { readonly type: "assistant" }>): Stepped => {
  const key = turnKey(event.message.id)
  const isSameTurn = Option.contains(open.turn, key)

  const turn: ReadonlyArray<Action> = isSameTurn
    ? []
    : [
        ...endTurn(open),
        Action.start({
          key,
          name: "claude.turn",
          parent: Option.none(),
          attributes: { "claude.message": event.message.id }
        })
      ]

  const uses = Array.flatMap(partsOf(event), (part) => (part.type === "tool_use" ? [part] : []))

  const tools: ReadonlyArray<Action> = Array.map(uses, (use) =>
    Action.start({
      key: toolKey(use.id),
      name: `claude.tool ${use.name}`,
      parent: Option.some(key),
      attributes: { "tool.name": use.name, "tool.arguments": String.substring(0, 300)(JSON.stringify(use.input)) }
    })
  )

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
