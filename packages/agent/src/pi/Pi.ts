import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/chord/context"
import type { JsonValue } from "@earendil-works/chord"
import {
  type Credential,
  type CredentialStore,
  type ImageContent,
  type Message,
  type TextContent,
  type ThinkingContent,
  type ToolCall as ModelToolCall,
  Type
} from "@earendil-works/pi-ai"
import { createModels } from "@earendil-works/pi-ai/models"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import {
  AssistantEntry,
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  type EntryRecord
} from "@earendil-works/pi-durable"
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node"
import { CodingTools } from "@earendil-works/pi-durable/tools"
import { Connection, packagedDaemon, RemoteExecutionEnv } from "@earendil-works/pi-env"
import { Option } from "effect"
import { mostHops, nextHop, permitted, type Reading, readable, refusal } from "../Web.ts"

export type Box = {
  readonly id: string
  readonly cwd: string
  readonly command: ReadonlyArray<string>
}

export type Decision = {
  readonly description: string
  readonly schema: Record<string, unknown>
}

export type Knowledge = { readonly baseUrl: string; readonly fetch: typeof globalThis.fetch }

export type WebReading = Reading & { readonly fetch: typeof globalThis.fetch }

export type Ask = {
  readonly directory: string
  readonly credentials: string
  readonly box: Box | undefined
  readonly knowledge: Knowledge | undefined
  readonly reading: WebReading | undefined
  readonly model: string
  readonly instructions: string
  readonly prompt: string
  readonly key: string
  readonly decision: Decision | undefined
}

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

const readCredentials = (file: string): Record<string, Credential> =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}

const writeCredentials = (file: string, all: Record<string, Credential | undefined>) => {
  writeFileSync(file, JSON.stringify(all, null, 2))
  chmodSync(file, 0o600)
}

export const fileCredentials = (file: string): CredentialStore => ({
  read: async (provider: string) => readCredentials(file)[provider],
  list: async () =>
    Object.entries(readCredentials(file)).map(([providerId, credential]) => ({
      providerId,
      type: credential.type
    })),
  modify: async (provider: string, change: (current: Credential | undefined) => Promise<Credential | undefined>) => {
    const all = readCredentials(file)
    const next = await change(all[provider])
    writeCredentials(file, { ...all, [provider]: next })
    return next
  },
  delete: async (provider: string) => {
    const { [provider]: _removed, ...rest } = readCredentials(file)
    writeCredentials(file, rest)
  }
})

export const daemonFor = (arch: "arm64" | "x64") => packagedDaemon({ platform: "linux", arch })

const models = (credentials: string) => {
  const all = createModels({ credentials: fileCredentials(credentials) })
  all.setProvider(openaiProvider())
  return all
}

export const login = async (
  credentials: string,
  deviceId: string,
  show: (url: string) => void,
  signal: AbortSignal
): Promise<void> => {
  await models(credentials).login(
    "openai",
    "oauth",
    {
      signal,
      prompt: () => new Promise<string>(() => undefined),
      notify: (event) => (event.type === "auth_url" ? show(event.url) : undefined)
    },
    { agentName: "tether", getDeviceId: () => deviceId }
  )
}

const decideTool = (decision: Decision) =>
  defineTool({
    name: "decide",
    description: `${decision.description} Call this exactly once, as your final step, with your decision.`,
    parameters: Type.Unsafe<JsonValue>(decision.schema),
    execute: async (args) => ({
      output: [{ type: "text" as const, text: "Decision recorded." }],
      structuredOutput: args,
      control: { terminate: true }
    })
  })

type Part = TextContent | ThinkingContent | ImageContent | ModelToolCall

const partsOf = (message: Message): ReadonlyArray<Part> => (Array.isArray(message.content) ? message.content : [])

const textOf = (entry: EntryRecord | undefined): string =>
  (entry?.model ?? [])
    .flatMap(partsOf)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("")

const clip = (text: string): string =>
  text.length > 4000 ? `${text.substring(0, 4000)}\n… (${text.length - 4000} more characters)` : text

const textOfMessage = (message: Message): string =>
  typeof message.content === "string"
    ? message.content
    : partsOf(message)
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")

const turnsOf = (messages: ReadonlyArray<Message>): ReadonlyArray<Turn> => {
  const finished = new Map(
    messages.flatMap((message) =>
      message.role === "toolResult" ? [[message.toolCallId, message.timestamp] as const] : []
    )
  )
  return messages.flatMap((message): ReadonlyArray<Turn> => {
    if (message.role === "user")
      return [
        { role: "user", text: clip(textOfMessage(message)), tool: "", failed: false, at: message.timestamp, ms: 0 }
      ]
    if (message.role === "toolResult") {
      return [
        {
          role: "tool result",
          text: clip(textOfMessage(message)),
          tool: message.toolName,
          failed: message.isError,
          at: message.timestamp,
          ms: 0
        }
      ]
    }
    if (message.role !== "assistant") return []
    const answered = message.timestamp + (message.durationMs ?? 0)
    const turn: Turn = {
      role: "model turn",
      text: "",
      tool: "",
      failed: false,
      at: message.timestamp,
      ms: message.durationMs ?? 0
    }

    return [
      turn,
      ...partsOf(message).flatMap((part): ReadonlyArray<Turn> => {
        if (part.type === "text") {
          return part.text.trim() === ""
            ? []
            : [
                {
                  role: "assistant",
                  text: clip(part.text),
                  tool: "",
                  failed: false,
                  at: message.timestamp,
                  ms: message.durationMs ?? 0
                }
              ]
        }
        if (part.type === "toolCall") {
          return [
            {
              role: "tool call",
              text: clip(JSON.stringify(part.arguments, null, 2)),
              tool: part.name,
              failed: false,
              at: answered,
              ms: Math.max(0, (finished.get(part.id) ?? answered) - answered)
            }
          ]
        }
        return []
      })
    ]
  })
}

const toolCallsOf = (entries: ReadonlyArray<EntryRecord>) =>
  entries
    .filter((entry) => entry.kind === "pi.assistant")
    .flatMap((entry) => entry.model ?? [])
    .flatMap(partsOf)
    .flatMap((part) => (part.type === "toolCall" ? [part] : []))

const failedCalls = (entries: ReadonlyArray<EntryRecord>): ReadonlySet<string> =>
  new Set(
    entries
      .filter((entry) => entry.kind === "pi.tool-result")
      .flatMap((entry) => entry.model ?? [])
      .flatMap((message) => (message.role === "toolResult" && message.isError ? [message.toolCallId] : []))
  )

const getJson = async (knowledge: Knowledge, path: string): Promise<unknown> => {
  const response = await knowledge.fetch(`${knowledge.baseUrl}${path}`)
  return response.json()
}

const knowledgeTools = (knowledge: Knowledge) => [
  defineTool({
    name: "search_help_center",
    description: "Search the customer help center. Returns matching articles with an id, title and snippet.",
    parameters: Type.Object({ query: Type.String() }),
    execute: async (args) => ({
      output: [
        {
          type: "text" as const,
          text: JSON.stringify(await getJson(knowledge, `/search?q=${encodeURIComponent(args.query)}`), null, 2)
        }
      ]
    })
  }),
  defineTool({
    name: "read_help_article",
    description: "Read one help center article in full by its id.",
    parameters: Type.Object({ id: Type.String() }),
    execute: async (args) => ({
      output: [
        {
          type: "text" as const,
          text: JSON.stringify(await getJson(knowledge, `/articles/${encodeURIComponent(args.id)}`), null, 2)
        }
      ]
    })
  })
]

const isRedirect = (status: number) => status >= 300 && status < 400

const follow = (url: string, response: Response, reading: WebReading, hops: number): Promise<string> => {
  const next = nextHop(url, response.headers.get("location"), reading)
  if (Option.isNone(next) || hops >= mostHops)
    return Promise.resolve(`Not read: ${url} redirects somewhere that is not on the reading list.`)
  return readPage(next.value, reading, hops + 1)
}

const readPage = async (url: string, reading: WebReading, hops = 0): Promise<string> => {
  if (Option.isNone(permitted(url, reading))) return refusal(url, reading)
  const response = await reading.fetch(url, { redirect: "manual", headers: { accept: "text/html,text/plain" } })
  if (isRedirect(response.status)) return follow(url, response, reading, hops)
  if (!response.ok) return `Not read: ${url} answered ${response.status}.`
  return readable(await response.text(), reading.limit)
}

const readingTools = (reading: WebReading) => [
  defineTool({
    name: "read_web_page",
    description: `Read one web page as plain text. Only https pages on these hosts: ${reading.allow.join(", ")}. tether fetches the page outside your box; the box itself has no internet.`,
    parameters: Type.Object({ url: Type.String() }),
    execute: async (args) => ({ output: [{ type: "text" as const, text: await readPage(args.url, reading) }] })
  })
]

export const ask = async (input: Ask, signal: AbortSignal): Promise<Answer> => {
  const context = withAbortSignal(signal, BACKGROUND_CONTEXT)
  const registry = createRegistry()
  const box = input.box
  if (box !== undefined) registry.install(CodingTools)
  if (input.knowledge !== undefined)
    registry.install(defineExtension({ name: "knowledge", tools: knowledgeTools(input.knowledge) }))
  if (input.reading !== undefined)
    registry.install(defineExtension({ name: "reading", tools: readingTools(input.reading) }))
  const decision = input.decision
  if (decision !== undefined) registry.install(defineExtension({ name: "tether", tools: [decideTool(decision)] }))

  const connection = box === undefined ? undefined : new Connection({ command: [...box.command] })
  const storage = await openNodeJsonlStorage(input.directory, context, { fsync: true })
  const harness = await Harness.open(
    storage,
    {
      models: models(input.credentials),
      registry,
      identity: { attribution: { name: "tether", url: "https://gitea.sthloc.vip/sth/tether" } },
      ...(box === undefined || connection === undefined
        ? {}
        : { env: () => new RemoteExecutionEnv({ connection, id: box.id, cwd: box.cwd }) })
    },
    context
  )

  try {
    const agent = {
      model: { provider: "openai", modelId: input.model },
      instructions: input.instructions,
      ...(box === undefined ? {} : { cwd: box.cwd })
    }
    const root = await harness.root(context, { agent })
    await root.configure(agent, context)
    harness.resume()
    const submission = await root.submit({ type: "input", content: input.prompt, requestId: input.key }, context)
    const settled = await submission.wait(context)
    if (settled.status !== "done") throw new Error(`the agent did not answer: ${JSON.stringify(settled)}`)

    const page = await root.entries({ order: "ascending" }, 5000, undefined, context)
    const answerId = settled.type === "input" ? settled.answer : settled.entry
    const entries = page.items.filter((entry) => entry.id >= settled.entry && entry.id <= answerId)
    const calls = toolCallsOf(entries)
    const failed = failedCalls(entries)
    const decided = calls.findLast((call) => call.name === "decide")
    const totals = entries
      .filter((entry) => entry.kind === AssistantEntry.kind)
      .flatMap((entry) => entry.model ?? [])
      .flatMap((message) => (message.role === "assistant" ? [message.usage] : []))

    return {
      text: settled.type === "input" ? textOf(entries.find((entry) => entry.id === settled.answer)) : "",
      decision: decided?.arguments ?? null,
      transcript: turnsOf(entries.flatMap((entry) => entry.model ?? [])),
      tools: calls.map((call) => ({
        name: call.name,
        arguments: JSON.stringify(call.arguments).substring(0, 300),
        failed: failed.has(call.id)
      })),
      turns: entries.filter((entry) => entry.kind === AssistantEntry.kind).length,
      tokens: {
        input: totals.reduce((sum, model) => sum + model.input, 0),
        output: totals.reduce((sum, model) => sum + model.output, 0),
        cached: totals.reduce((sum, model) => sum + model.cacheRead, 0)
      },
      cost: totals.reduce((sum, model) => sum + model.cost.total, 0)
    }
  } finally {
    await harness.close(context)
    connection?.close()
  }
}
