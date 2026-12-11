import { Context, Effect, Layer, Option, Redacted, Schema, String } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

export class ChatError extends Schema.TaggedError<ChatError, { readonly brand: unique symbol }>()("ChatError", {
  action: Schema.String,
  detail: Schema.String
}) {
  override get message() {
    return `chat could not ${this.action}: ${this.detail}`
  }
}

export const Place = Schema.Struct({
  platform: Schema.Literals(["slack", "discord", "intercom"]),
  channel: Schema.String,
  thread: Schema.String
})

export type Place = typeof Place.Type

const SlackOk = Schema.Struct({ ok: Schema.Boolean, error: Schema.optionalKey(Schema.String) })

const SlackConnection = Schema.Struct({ ok: Schema.Boolean, url: Schema.optionalKey(Schema.String) })

export type ChatConfig = {
  readonly slack: {
    readonly api: string
    readonly bot: Option.Option<Redacted.Redacted>
    readonly app: Option.Option<Redacted.Redacted>
  }
  readonly discord: {
    readonly api: string
    readonly token: Option.Option<Redacted.Redacted>
    readonly gateway: Option.Option<string>
  }
  readonly intercom: { readonly api: string; readonly token: Option.Option<Redacted.Redacted> }
}

const missing = (action: string, name: string) => new ChatError({ action, detail: `no ${name} token configured` })

const failed = (action: string) => (error: { readonly message: string }) =>
  new ChatError({ action, detail: error.message })

const bearer = (token: Option.Option<Redacted.Redacted>, scheme: string) =>
  Option.map(token, (value) => `${scheme} ${Redacted.value(value)}`)

export class Chat extends Context.Service<
  Chat,
  {
    readonly config: ChatConfig
    post(place: Place, text: string): Effect.Effect<void, ChatError>
    acknowledge(place: Place, message: string): Effect.Effect<void, ChatError>
    slackSocketUrl: Effect.Effect<string, ChatError>
  }
>()("tether/server/Chat") {
  static readonly layer = (config: ChatConfig) =>
    Layer.effect(
      Chat,
      Effect.gen(function* () {
        const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk)

        const send = Effect.fnUntraced(function* (
          action: string,
          url: string,
          authorization: Option.Option<string>,
          body: Schema.JsonObject
        ) {
          const header = yield* Effect.mapError(Effect.fromOption(authorization), () => missing(action, action))

          return yield* HttpClientRequest.post(url).pipe(
            HttpClientRequest.setHeader("Authorization", header),
            HttpClientRequest.bodyJsonUnsafe(body),
            http.execute,
            Effect.flatMap((response) =>
              response.status === 204 ? Effect.succeed({}) : HttpClientResponse.schemaBodyJson(Schema.Json)(response)
            ),
            Effect.mapError(failed(action))
          )
        })

        const slack = Effect.fnUntraced(function* (
          method: string,
          token: Option.Option<Redacted.Redacted>,
          body: Schema.JsonObject
        ) {
          const response = yield* send(method, `${config.slack.api}/${method}`, bearer(token, "Bearer"), body)
          const ok = yield* Schema.decodeUnknownEffect(SlackOk)(response).pipe(Effect.mapError(failed(method)))

          if (!ok.ok) return yield* new ChatError({ action: method, detail: ok.error ?? "not ok" })

          return response
        })

        const discord = (path: string, body: Schema.JsonObject) =>
          Effect.asVoid(send(path, `${config.discord.api}${path}`, bearer(config.discord.token, "Bot"), body))

        const post = Effect.fn("Chat.post")(function* (place: Place, text: string) {
          if (place.platform === "slack") {
            return yield* Effect.asVoid(
              slack("chat.postMessage", config.slack.bot, { channel: place.channel, thread_ts: place.thread, text })
            )
          }

          if (place.platform === "intercom") {
            return yield* Effect.asVoid(
              send(
                "reply in Intercom",
                `${config.intercom.api}/conversations/${place.channel}/reply`,
                bearer(config.intercom.token, "Bearer"),
                {
                  type: "admin",
                  message_type: "comment",
                  body: text
                }
              )
            )
          }

          return yield* discord(`/channels/${place.channel}/messages`, {
            content: String.substring(0, 1990)(text),
            ...(place.thread === "" ? {} : { message_reference: { message_id: place.thread } })
          })
        })

        const acknowledge = Effect.fn("Chat.acknowledge")(function* (place: Place, message: string) {
          if (place.platform === "slack") {
            return yield* Effect.asVoid(
              slack("reactions.add", config.slack.bot, { channel: place.channel, timestamp: message, name: "eyes" })
            )
          }

          if (place.platform === "discord") return yield* discord(`/channels/${place.channel}/typing`, {})
        })

        const slackSocketUrl = Effect.gen(function* () {
          const response = yield* slack("apps.connections.open", config.slack.app, {})

          const connection = yield* Schema.decodeUnknownEffect(SlackConnection)(response).pipe(
            Effect.mapError(failed("open a Slack socket"))
          )

          return yield* Effect.mapError(
            Effect.fromOption(Option.fromUndefinedOr(connection.url)),
            () => new ChatError({ action: "open a Slack socket", detail: "no url" })
          )
        })

        return Chat.of({ config, post, acknowledge, slackSocketUrl })
      })
    )
}
