import { Array, Effect, Layer, Option, Predicate, Redacted, Ref, Schedule, Schema, Stream, String } from "effect"
import { Socket } from "effect/socket"
import { startRun } from "../Steps.ts"
import { Reply } from "../workflows/Reply.ts"
import { Chat, type Place } from "./Chat.ts"

const decoder = new TextDecoder()

const text = (chunk: Uint8Array | string): string => (Predicate.isString(chunk) ? chunk : decoder.decode(chunk))

const frames = (socket: Socket.Socket) =>
  Stream.unwrap(
    Effect.map(socket.reader, (reader) =>
      Stream.fromEffectRepeat(reader.pull).pipe(Stream.flattenIterable, Stream.map(text))
    )
  )

const encodeJson = (value: Schema.Json) => Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(value)

const repoIn = (message: string): Option.Option<string> =>
  Option.fromNullishOr(/https:\/\/(gitea\.sthloc\.vip|github\.com)\/[\w.-]+\/[\w.-]+/.exec(message)?.[0])

const withoutMentions = (message: string, mention: RegExp): string => String.trim(String.replace(mention, "")(message))

export const reply = Effect.fnUntraced(function* (options: {
  readonly requestId: string
  readonly message: string
  readonly place: Place
  readonly ack: string
  readonly model: string
}) {
  const chat = yield* Chat
  yield* Effect.ignore(chat.acknowledge(options.place, options.ack))

  const executionId = yield* startRun(Reply, {
    requestId: options.requestId,
    place: options.place,
    prompt: options.message,
    model: options.model,
    ...Option.match(repoIn(options.message), { onNone: () => ({}), onSome: (repo) => ({ repo }) })
  })

  yield* Effect.logInfo(`reply started for ${options.place.platform} ${options.requestId}`)

  return executionId
})

const SlackEvent = Schema.Struct({
  type: Schema.String,
  text: Schema.optionalKey(Schema.String),
  channel: Schema.String,
  ts: Schema.String,
  thread_ts: Schema.optionalKey(Schema.String),
  bot_id: Schema.optionalKey(Schema.String),
  channel_type: Schema.optionalKey(Schema.String)
})

const SlackEnvelope = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.String,
    envelope_id: Schema.optionalKey(Schema.String),
    payload: Schema.optionalKey(Schema.Struct({ event: Schema.optionalKey(SlackEvent) }))
  })
)

const answersTo = (event: typeof SlackEvent.Type): boolean => {
  if (event.bot_id !== undefined) return false

  return event.type === "app_mention" || event.channel_type === "im"
}

const slackEvent = Effect.fnUntraced(function* (event: typeof SlackEvent.Type, model: string) {
  if (!answersTo(event)) return

  yield* Effect.forkDetach(
    reply({
      requestId: `slack:${event.channel}:${event.ts}`,
      place: { platform: "slack", channel: event.channel, thread: event.thread_ts ?? event.ts },
      ack: event.ts,
      message: withoutMentions(event.text ?? "", /<@[A-Z0-9]+>/g),
      model
    })
  )
})

const slackSession = Effect.fnUntraced(function* (model: string) {
  const chat = yield* Chat
  const url = yield* chat.slackSocketUrl
  const socket = yield* Socket.makeWebSocket(url)
  const write = yield* socket.writer
  yield* Effect.logInfo("connected to Slack")

  const handle = Effect.fnUntraced(function* (envelope: typeof SlackEnvelope.Type) {
    if (envelope.envelope_id !== undefined) {
      const ack = yield* encodeJson({ envelope_id: envelope.envelope_id })
      yield* write.write(ack)
    }

    const event = envelope.payload?.event

    if (event !== undefined) yield* slackEvent(event, model)
  })

  yield* frames(socket).pipe(
    Stream.mapEffect((raw) => readable("Slack", Schema.decodeEffect(SlackEnvelope)(raw))),
    Stream.takeWhile((envelope) =>
      Option.match(envelope, { onNone: () => true, onSome: (found) => found.type !== "disconnect" })
    ),
    Stream.runForEach(Option.match({ onNone: () => Effect.void, onSome: handle }))
  )
}, Effect.scoped)

const DiscordFrame = Schema.fromJsonString(
  Schema.Struct({
    op: Schema.Finite,
    s: Schema.NullOr(Schema.Finite),
    t: Schema.NullOr(Schema.String),
    d: Schema.Json
  })
)

const Hello = Schema.Struct({ heartbeat_interval: Schema.Finite })

const Ready = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) })

const Message = Schema.Struct({
  id: Schema.String,
  channel_id: Schema.String,
  content: Schema.String,
  guild_id: Schema.optionalKey(Schema.String),
  author: Schema.Struct({ bot: Schema.optionalKey(Schema.Boolean) }),
  mentions: Schema.Array(Schema.Struct({ id: Schema.String }))
})

const intents = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15)

const addressedTo = (message: typeof Message.Type, self: string): boolean => {
  if (message.author.bot === true) return false

  if (message.guild_id === undefined) return true

  return Array.some(message.mentions, (mention) => mention.id === self)
}

const discordSession = Effect.fnUntraced(function* (gateway: string, token: Redacted.Redacted, model: string) {
  const socket = yield* Socket.makeWebSocket(gateway)
  const write = yield* socket.writer
  const sequence = yield* Ref.make<number | null>(null)
  const me = yield* Ref.make("")
  const send = (payload: Schema.Json) => Effect.flatMap(encodeJson(payload), write.write)

  const hello = Effect.fnUntraced(function* (data: Schema.Json) {
    const greeting = yield* Schema.decodeUnknownEffect(Hello)(data)
    yield* Ref.get(sequence).pipe(
      Effect.flatMap((last) => send({ op: 1, d: last })),
      Effect.repeat(Schedule.spaced(`${greeting.heartbeat_interval} millis`)),
      Effect.forkScoped
    )
    yield* send({
      op: 2,
      d: { token: Redacted.value(token), intents, properties: { os: "macos", browser: "tether", device: "tether" } }
    })
  })

  const ready = Effect.fnUntraced(function* (data: Schema.Json) {
    const greeting = yield* Schema.decodeUnknownEffect(Ready)(data)
    yield* Ref.set(me, greeting.user.id)
    yield* Effect.logInfo("connected to Discord")
  })

  const created = Effect.fnUntraced(function* (data: Schema.Json) {
    const message = yield* Schema.decodeUnknownEffect(Message)(data)
    const self = yield* Ref.get(me)

    if (!addressedTo(message, self)) return

    yield* Effect.forkDetach(
      reply({
        requestId: `discord:${message.channel_id}:${message.id}`,
        place: { platform: "discord", channel: message.channel_id, thread: message.id },
        ack: message.id,
        message: withoutMentions(message.content, /<@!?\d+>/g),
        model
      })
    )
  })

  const handle = Effect.fnUntraced(function* (raw: string) {
    const frame = yield* Schema.decodeEffect(DiscordFrame)(raw)

    if (frame.s !== null) yield* Ref.set(sequence, frame.s)

    if (frame.op === 10) return yield* hello(frame.d)

    if (frame.t === "READY") return yield* ready(frame.d)

    if (frame.t === "MESSAGE_CREATE") return yield* created(frame.d)
  })

  yield* frames(socket).pipe(
    Stream.runForEach((raw) => handle(raw).pipe(Effect.catchTag("SchemaError", skipped("Discord"))))
  )
}, Effect.scoped)

const skipped = (platform: string) => (error: Schema.SchemaError) =>
  Effect.logWarning(`skipped an unreadable ${platform} frame: ${error.message}`)

const readable = <A, R>(platform: string, decoded: Effect.Effect<A, Schema.SchemaError, R>) =>
  decoded.pipe(Effect.tapError(skipped(platform)), Effect.option)

const forever = <E, R>(name: string, session: Effect.Effect<void, E, R>) =>
  session.pipe(
    Effect.tapCause((cause) => Effect.logWarning(`${name} connection ended`, cause)),
    Effect.ignore,
    Effect.repeat(Schedule.spaced("3 seconds")),
    Effect.forkScoped
  )

export const ChatListeners = (model: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const chat = yield* Chat
      yield* Option.isSome(chat.config.slack.app) ? forever("Slack", slackSession(model)) : Effect.void
      yield* Option.match(Option.all({ gateway: chat.config.discord.gateway, token: chat.config.discord.token }), {
        onNone: () => Effect.void,
        onSome: ({ gateway, token }) => Effect.asVoid(forever("Discord", discordSession(gateway, token, model)))
      })
    })
  )
