import { Effect, Layer, Redacted, Schema, String } from "effect"
import { Hex } from "effect/encoding"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import type { Place } from "./chat/Chat.ts"
import { Chat } from "./chat/Chat.ts"
import { signal } from "./Signal.ts"
import { Change } from "./workflows/Change.ts"
import { Label } from "./workflows/Label.ts"
import { type Persona, Thread } from "./workflows/Thread.ts"
import { Triage } from "./workflows/Triage.ts"

export type HookOptions = {
  readonly secret: Redacted.Redacted
  readonly model: string
  readonly chatModel: string
  readonly productRepo: string
  readonly helpCenter: string
  readonly checkInSeconds: number
  readonly reviewReminderSeconds: number
  readonly checkIns: number
  readonly channels: Readonly<Record<string, Persona>>
}

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  status: Schema.Finite,
  reason: Schema.String
}) {}

const accepted = (body: string) => HttpServerResponse.text(body, { status: 202 })

const header = Effect.fnUntraced(function* (name: string) {
  const request = yield* HttpServerRequest.HttpServerRequest
  return request.headers[name]
})

const bearer = Effect.fnUntraced(function* (options: HookOptions) {
  const given = yield* header("authorization")
  if (given !== `Bearer ${Redacted.value(options.secret)}`) {
    return yield* new Refused({ status: 401, reason: "wrong or missing secret" })
  }
})

const encoder = new TextEncoder()

const signature = Effect.fnUntraced(function* (secret: string, body: string) {
  const key = yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  )
  const signed = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(body)))
  return `sha256=${Hex.encode(new Uint8Array(signed))}`
})

const signedBody = Effect.fnUntraced(function* (options: HookOptions) {
  const request = yield* HttpServerRequest.HttpServerRequest
  const body = yield* request.text
  const expected = yield* signature(Redacted.value(options.secret), body)
  if (request.headers["x-hub-signature-256"] !== expected) {
    return yield* new Refused({ status: 401, reason: "signature does not match" })
  }

  return body
})

const hook = <E extends { readonly message: string }, R>(
  name: string,
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E | Refused, R>
) =>
  HttpRouter.add(
    "POST",
    `/hooks/${name}`,
    handler.pipe(
      Effect.catch((error) =>
        Effect.succeed(
          Schema.is(Refused)(error)
            ? HttpServerResponse.text(error.reason, { status: error.status })
            : HttpServerResponse.text(`unreadable event: ${error.message}`, { status: 400 })
        )
      ),
      Effect.withSpan(`hook ${name}`)
    )
  )

const PullRequestEvent = Schema.Struct({
  action: Schema.String,
  number: Schema.Finite,
  pull_request: Schema.Struct({ head: Schema.Struct({ sha: Schema.String }) }),
  repository: Schema.Struct({ name: Schema.String, owner: Schema.Struct({ login: Schema.String }) })
})

const labelling = new Set(["opened", "reopened", "synchronized", "synchronize"])

const startLabel = Effect.fnUntraced(function* (
  forge: "gitea" | "github",
  event: typeof PullRequestEvent.Type,
  model: string
) {
  if (!labelling.has(event.action)) return accepted(`ignored: ${event.action}`)
  const executionId = yield* Label.execute(
    {
      requestId: `${forge}:${event.repository.owner.login}/${event.repository.name}#${event.number}@${event.pull_request.head.sha}`,
      forge,
      owner: event.repository.owner.login,
      repo: event.repository.name,
      number: event.number,
      model
    },
    { discard: true }
  )
  return accepted(`labelling started: ${executionId}`)
})

const gitea = (options: HookOptions) =>
  hook(
    "gitea",
    Effect.gen(function* () {
      yield* bearer(options)
      if ((yield* header("x-gitea-event")) !== "pull_request") return accepted("ignored: not a pull request event")
      const event = yield* HttpServerRequest.schemaBodyJson(PullRequestEvent)
      return yield* startLabel("gitea", event, options.model)
    })
  )

const github = (options: HookOptions) =>
  hook(
    "github",
    Effect.gen(function* () {
      const body = yield* signedBody(options)
      if ((yield* header("x-github-event")) !== "pull_request") return accepted("ignored: not a pull request event")
      const event = yield* Schema.decodeEffect(Schema.fromJsonString(PullRequestEvent))(body)
      return yield* startLabel("github", event, options.model)
    })
  )

const startThread = Effect.fn("startThread")(function* (
  options: HookOptions,
  thread: {
    readonly requestId: string
    readonly place: Place
    readonly persona: Persona
    readonly prompt: string
    readonly ack: string
  }
) {
  yield* Effect.ignore((yield* Chat).acknowledge(thread.place, thread.ack))
  return yield* Thread.execute(
    {
      requestId: thread.requestId,
      place: thread.place,
      persona: thread.persona,
      prompt: thread.prompt,
      repo: `${options.productRepo}.git`,
      helpCenter: options.helpCenter,
      model: thread.persona === "product" || thread.persona === "support" ? options.model : options.chatModel,
      checkInSeconds: options.checkInSeconds,
      checkIns: options.checkIns
    },
    { discard: true }
  )
})

const prRequest = /^make a pr:\s*/i

const startChange = Effect.fn("startChange")(function* (
  options: HookOptions,
  requestId: string,
  request: string,
  requestedBy: string
) {
  const [owner = "", repo = ""] = String.split("/")(new URL(options.productRepo).pathname).filter((part) => part !== "")
  return yield* Change.execute(
    {
      requestId,
      forge: "gitea",
      owner,
      repo,
      request,
      requestedBy,
      model: options.model,
      checkInSeconds: options.reviewReminderSeconds,
      checkIns: options.checkIns
    },
    { discard: true }
  )
})

const threadRun = (requestId: string) =>
  Thread.executionId({
    requestId,
    place: { platform: "slack", channel: "", thread: "" },
    persona: "customer",
    prompt: "",
    repo: "",
    helpCenter: "",
    model: "",
    checkInSeconds: 0,
    checkIns: 0
  })

const SlackEvent = Schema.Struct({
  type: Schema.String,
  challenge: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(
    Schema.Struct({
      type: Schema.String,
      text: Schema.String,
      user: Schema.optionalKey(Schema.String),
      channel: Schema.String,
      ts: Schema.String,
      thread_ts: Schema.optionalKey(Schema.String)
    })
  )
})

const mentions = /<@[A-Z0-9]+>/g

const slack = (options: HookOptions) =>
  hook(
    "slack",
    Effect.gen(function* () {
      yield* bearer(options)
      const body = yield* HttpServerRequest.schemaBodyJson(SlackEvent)
      if (body.type === "url_verification") return HttpServerResponse.text(body.challenge ?? "")
      const event = body.event
      if (event === undefined) return accepted("ignored: no event")
      const text = String.trim(String.replaceAll(mentions, "")(event.text))
      if (event.type === "message" && event.thread_ts !== undefined) {
        const runId = yield* threadRun(`slack:${event.channel}:${event.thread_ts}`)
        yield* signal(Thread, runId, { text: `${event.user ?? "someone"}: ${text}`, source: `slack ${event.ts}` })
        return accepted(`delivered to run: ${runId}`)
      }
      if (event.type !== "app_mention") return accepted(`ignored: ${event.type}`)
      if (prRequest.test(text)) {
        const runId = yield* startChange(
          options,
          `slack:${event.channel}:${event.ts}`,
          String.replace(prRequest, "")(text),
          event.user ?? "someone in Slack"
        )
        return accepted(`change started: ${runId}`)
      }
      const runId = yield* startThread(options, {
        requestId: `slack:${event.channel}:${event.ts}`,
        place: { platform: "slack", channel: event.channel, thread: event.thread_ts ?? event.ts },
        persona: options.channels[event.channel] ?? "engineer",
        prompt: text,
        ack: event.ts
      })
      return accepted(`thread started: ${runId}`)
    })
  )

const DiscordEvent = Schema.Struct({
  t: Schema.String,
  d: Schema.Struct({
    id: Schema.String,
    channel_id: Schema.String,
    content: Schema.String,
    author: Schema.optionalKey(Schema.Struct({ username: Schema.String })),
    message_reference: Schema.optionalKey(Schema.Struct({ message_id: Schema.String }))
  })
})

const discord = (options: HookOptions) =>
  hook(
    "discord",
    Effect.gen(function* () {
      yield* bearer(options)
      const body = yield* HttpServerRequest.schemaBodyJson(DiscordEvent)
      if (body.t !== "MESSAGE_CREATE") return accepted(`ignored: ${body.t}`)
      const text = String.trim(String.replaceAll(/<@!?\d+>/g, "")(body.d.content))
      const reference = body.d.message_reference?.message_id
      if (reference !== undefined) {
        const runId = yield* threadRun(`discord:${body.d.channel_id}:${reference}`)
        yield* signal(Thread, runId, {
          text: `${body.d.author?.username ?? "someone"}: ${text}`,
          source: `discord ${body.d.id}`
        })
        return accepted(`delivered to run: ${runId}`)
      }
      const runId = yield* startThread(options, {
        requestId: `discord:${body.d.channel_id}:${body.d.id}`,
        place: { platform: "discord", channel: body.d.channel_id, thread: body.d.id },
        persona: options.channels[body.d.channel_id] ?? "engineer",
        prompt: text,
        ack: body.d.id
      })
      return accepted(`thread started: ${runId}`)
    })
  )

const JiraEvent = Schema.Struct({ webhookEvent: Schema.String, issue: Schema.Struct({ key: Schema.String }) })

const jira = (options: HookOptions) =>
  hook(
    "jira",
    Effect.gen(function* () {
      yield* bearer(options)
      const body = yield* HttpServerRequest.schemaBodyJson(JiraEvent)
      if (body.webhookEvent !== "jira:issue_created") return accepted(`ignored: ${body.webhookEvent}`)
      const executionId = yield* Triage.execute(
        { requestId: `jira:${body.issue.key}`, key: body.issue.key, model: options.model },
        { discard: true }
      )
      return accepted(`triage started: ${executionId}`)
    })
  )

const IntercomEvent = Schema.Struct({
  topic: Schema.String,
  data: Schema.Struct({
    item: Schema.Struct({
      id: Schema.String,
      source: Schema.Struct({ body: Schema.String, author: Schema.Struct({ name: Schema.String }) }),
      part: Schema.optionalKey(Schema.Struct({ id: Schema.String, body: Schema.String }))
    })
  })
})

const intercom = (options: HookOptions) =>
  hook(
    "intercom",
    Effect.gen(function* () {
      yield* bearer(options)
      const body = yield* HttpServerRequest.schemaBodyJson(IntercomEvent)
      const item = body.data.item
      if (body.topic === "conversation.user.replied" && item.part !== undefined) {
        const runId = yield* threadRun(`intercom:${item.id}`)
        yield* signal(Thread, runId, {
          text: `${item.source.author.name}: ${item.part.body}`,
          source: `intercom ${item.part.id}`
        })
        return accepted(`delivered to run: ${runId}`)
      }
      if (body.topic !== "conversation.user.created") return accepted(`ignored: ${body.topic}`)
      const runId = yield* startThread(options, {
        requestId: `intercom:${item.id}`,
        place: { platform: "intercom", channel: item.id, thread: item.id },
        persona: "customer",
        prompt: `${item.source.author.name} writes: ${item.source.body}`,
        ack: item.id
      })
      return accepted(`thread started: ${runId}`)
    })
  )

export const Health = HttpRouter.add("GET", "/health", HttpServerResponse.text("ok"))

export const Routes = (options: HookOptions) =>
  Layer.mergeAll(
    gitea(options),
    github(options),
    slack(options),
    discord(options),
    jira(options),
    intercom(options),
    Health
  )
