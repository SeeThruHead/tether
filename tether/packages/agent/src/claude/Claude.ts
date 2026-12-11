import { Array, DateTime, Effect, Option, Predicate, Result, Schema, String } from "effect"
import { Digest } from "effect/crypto"
import { type Answer, clip, type ToolCall, type Turn } from "../Answer.ts"
import type { Decision } from "../Decision.ts"

export const ClaudeSession = Schema.String.pipe(Schema.brand("ClaudeSession"))

export type ClaudeSession = typeof ClaudeSession.Type

export type Run = {
  readonly session: ClaudeSession
  readonly resume: boolean
  readonly model: string
  readonly instructions: string
  readonly decision: Decision | undefined
}

const Text = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })

const ToolUse = Schema.Struct({
  type: Schema.Literal("tool_use"),
  id: Schema.String,
  name: Schema.String,
  input: Schema.Unknown
})

const ToolResult = Schema.Struct({
  type: Schema.Literal("tool_result"),
  tool_use_id: Schema.String,
  content: Schema.Unknown,
  is_error: Schema.optionalKey(Schema.Boolean)
})

const Part = Schema.Union([Text, ToolUse, ToolResult])

export type Part = typeof Part.Type

const Assistant = Schema.Struct({
  type: Schema.Literal("assistant"),
  message: Schema.Struct({ id: Schema.String, content: Schema.Array(Schema.Unknown) }),
  timestamp: Schema.optionalKey(Schema.String)
})

const User = Schema.Struct({
  type: Schema.Literal("user"),
  message: Schema.Struct({ content: Schema.Union([Schema.String, Schema.Array(Schema.Unknown)]) }),
  timestamp: Schema.optionalKey(Schema.String)
})

const Finished = Schema.Struct({
  type: Schema.Literal("result"),
  subtype: Schema.String,
  is_error: Schema.Boolean,
  result: Schema.optionalKey(Schema.String),
  structured_output: Schema.optionalKey(Schema.Unknown),
  total_cost_usd: Schema.Finite,
  usage: Schema.Struct({
    input_tokens: Schema.Finite,
    output_tokens: Schema.Finite,
    cache_read_input_tokens: Schema.optionalKey(Schema.Finite),
    cache_creation_input_tokens: Schema.optionalKey(Schema.Finite)
  }),
  session_id: Schema.String
})

const Event = Schema.Union([Assistant, User, Finished])

export type Event = typeof Event.Type

type Placed = { readonly part: Part; readonly at: number; readonly event: Event; readonly index: number }

type Calls = ReturnType<typeof toolUses>

type Results = ReturnType<typeof toolResults>

export class Unfinished extends Schema.TaggedError<Unfinished, { readonly brand: unique symbol }>()("Unfinished", {}) {
  override get message() {
    return "Claude Code stopped before it gave a result"
  }
}

export class ClaudeFailed extends Schema.TaggedError<ClaudeFailed, { readonly brand: unique symbol }>()(
  "ClaudeFailed",
  { subtype: Schema.String, detail: Schema.String }
) {
  override get message() {
    return this.detail
  }
}

export const configDirectory = "/home/box/claude"

const hex = (from: number, to: number) => String.substring(from, to)

const uuidOf = (digest: string): ClaudeSession =>
  ClaudeSession.make(
    `${hex(0, 8)(digest)}-${hex(8, 12)(digest)}-4${hex(13, 16)(digest)}-8${hex(17, 20)(digest)}-${hex(20, 32)(digest)}`
  )

const instructionsOf = (run: Run): string =>
  run.decision === undefined
    ? run.instructions
    : `${run.instructions}\n\nWhen you are done, give your decision as the structured output: ${run.decision.description}`

const keep = <A, B>(items: ReadonlyArray<A>, pick: (item: A, index: number) => Option.Option<B>): Array<B> =>
  Array.getSomes(Array.map(items, pick))

const partOf = Schema.decodeUnknownOption(Part)

const textOfPart = Schema.decodeUnknownOption(Text)

export const partsOf = (event: Event): ReadonlyArray<Part> => {
  if (event.type === "result") return []
  const content = event.message.content

  return Predicate.isString(content) ? [{ type: "text", text: content }] : keep(content, (item) => partOf(item))
}

const ResultContent = Schema.Union([Schema.String, Schema.Array(Schema.Unknown)])

const resultContentOf = Schema.decodeUnknownOption(ResultContent)

const textOfContent = (content: typeof ResultContent.Type): string =>
  Predicate.isString(content)
    ? content
    : Array.join(
        keep(content, (item) => Option.map(textOfPart(item), (text) => text.text)),
        ""
      )

const textOf = (content: (typeof ToolResult.Type)["content"]): string =>
  Option.match(resultContentOf(content), { onNone: () => "", onSome: textOfContent })

const millisOf = (event: Event, previous: number): number => {
  if (event.type === "result" || event.timestamp === undefined) return previous

  return Option.match(DateTime.make(event.timestamp), { onNone: () => previous, onSome: DateTime.toEpochMillis })
}

const timesOf = (events: ReadonlyArray<Event>, startedAt: number): ReadonlyArray<number> =>
  Array.drop(
    Array.scan(events, startedAt, (previous, event) => millisOf(event, previous)),
    1
  )

const placed = (events: ReadonlyArray<Event>, startedAt: number): ReadonlyArray<Placed> => {
  const times = timesOf(events, startedAt)

  return Array.flatMap(events, (event, index) =>
    Array.map(partsOf(event), (part) => ({ part, at: times[index] ?? startedAt, event, index }))
  )
}

const toolUses = (parts: ReadonlyArray<Placed>) =>
  keep(parts, ({ part, at }) => (part.type === "tool_use" ? Option.some({ ...part, at }) : Option.none()))

const toolResults = (parts: ReadonlyArray<Placed>) =>
  keep(parts, ({ part, at }) => (part.type === "tool_result" ? Option.some({ ...part, at }) : Option.none()))

const firstOfMessage = (events: ReadonlyArray<Event>, event: Event, index: number): boolean => {
  if (event.type !== "assistant") return false

  const first = Array.findFirstIndex(
    events,
    (other) => other.type === "assistant" && other.message.id === event.message.id
  )

  return Option.contains(first, index)
}

const modelTurn = (at: number): Turn => ({ role: "model turn", text: "", tool: "", failed: false, at, ms: 0 })

const turnOf =
  (calls: Calls, results: Results) =>
  ({ part, at, event }: Placed): ReadonlyArray<Turn> => {
    const role = event.type === "assistant" ? "assistant" : "user"

    if (part.type === "text")
      return String.isEmpty(String.trim(part.text))
        ? []
        : [{ role, text: clip(part.text), tool: "", failed: false, at, ms: 0 }]

    if (part.type === "tool_use") {
      const finished = Array.findFirst(results, (result) => result.tool_use_id === part.id)

      return [
        {
          role: "tool call",
          text: clip(JSON.stringify(part.input, null, 2)),
          tool: part.name,
          failed: false,
          at,
          ms: Option.match(finished, { onNone: () => 0, onSome: (result) => Math.max(0, result.at - at) })
        }
      ]
    }

    const call = Array.findFirst(calls, (use) => use.id === part.tool_use_id)

    return [
      {
        role: "tool result",
        text: clip(textOf(part.content)),
        tool: Option.match(call, { onNone: () => "", onSome: (use) => use.name }),
        failed: part.is_error === true,
        at,
        ms: 0
      }
    ]
  }

const transcriptOf = (prompt: string, events: ReadonlyArray<Event>, startedAt: number): ReadonlyArray<Turn> => {
  const parts = placed(events, startedAt)
  const times = timesOf(events, startedAt)
  const turn = turnOf(toolUses(parts), toolResults(parts))

  const said = Array.flatMap(events, (event, index) => [
    ...(firstOfMessage(events, event, index) ? [modelTurn(times[index] ?? startedAt)] : []),
    ...Array.flatMap(
      Array.filter(parts, (part) => part.index === index),
      turn
    )
  ])

  return [{ role: "user", text: clip(prompt), tool: "", failed: false, at: startedAt, ms: 0 }, ...said]
}

const toolsOf = (events: ReadonlyArray<Event>, startedAt: number): ReadonlyArray<ToolCall> => {
  const parts = placed(events, startedAt)

  const failed = new Set(
    keep(toolResults(parts), (result) => (result.is_error === true ? Option.some(result.tool_use_id) : Option.none()))
  )

  return Array.map(toolUses(parts), (use) => ({
    name: use.name,
    arguments: String.substring(0, 300)(JSON.stringify(use.input)),
    failed: failed.has(use.id)
  }))
}

const turnsOf = (events: ReadonlyArray<Event>): number =>
  Array.length(Array.filter(events, (event, index) => firstOfMessage(events, event, index)))

export const sessionPath = (session: ClaudeSession): string => `${configDirectory}/projects/-work/${session}.jsonl`

export const sessionOf = Effect.fn("Claude.sessionOf")(function* (conversation: string) {
  const digest = yield* Digest.Digest
  const hashed = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(`tether claude ${conversation}`))

  return uuidOf(hashed)
})

export const argv = (run: Run): ReadonlyArray<string> => [
  "claude",
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  ...(run.resume ? ["--resume", run.session] : ["--session-id", run.session]),
  "--model",
  run.model,
  "--append-system-prompt",
  instructionsOf(run),
  "--permission-mode",
  "bypassPermissions",
  "--setting-sources",
  "",
  "--strict-mcp-config",
  "--disallowed-tools",
  "WebFetch,WebSearch",
  ...(run.decision === undefined ? [] : ["--json-schema", JSON.stringify(run.decision.schema)])
]

export const eventOf: (line: string) => Option.Option<Event> = Schema.decodeUnknownOption(Schema.fromJsonString(Event))

export const eventsOf = (output: string): ReadonlyArray<Event> =>
  keep(Array.filter(String.split("\n")(output), String.isNonEmpty), (line) => eventOf(line))

export const answerOf = (
  prompt: string,
  events: ReadonlyArray<Event>,
  startedAt: number
): Result.Result<Answer, Unfinished | ClaudeFailed> => {
  const finished = Array.findLast(events, (event) => event.type === "result")

  if (Option.isNone(finished) || finished.value.type !== "result") return Result.fail(new Unfinished())
  const result = finished.value

  if (result.is_error)
    return Result.fail(
      new ClaudeFailed({ subtype: result.subtype, detail: result.result ?? `Claude Code failed: ${result.subtype}` })
    )
  const read = result.usage.cache_read_input_tokens ?? 0
  const written = result.usage.cache_creation_input_tokens ?? 0

  return Result.succeed({
    text: result.result ?? "",
    transcript: transcriptOf(prompt, events, startedAt),
    decision: result.structured_output ?? null,
    tools: toolsOf(events, startedAt),
    turns: turnsOf(events),
    tokens: { input: result.usage.input_tokens + read + written, output: result.usage.output_tokens, cached: read },
    cost: result.total_cost_usd
  })
}
