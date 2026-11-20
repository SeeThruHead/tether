import { Context, Duration, Effect, Layer, Option, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

export const RoomChannel = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  Schema.brand("RoomChannel")
)
export type RoomChannel = typeof RoomChannel.Type

export const RoomMessageKey = Schema.String.pipe(Schema.brand("RoomMessageKey"))
export type RoomMessageKey = typeof RoomMessageKey.Type

export class RoomsError extends Schema.TaggedError<RoomsError, { readonly brand: unique symbol }>()("RoomsError", {
  detail: Schema.String
}) {
  override get message() {
    return `the agent rooms did not take the message: ${this.detail}`
  }
}

export type RoomMessage = { readonly channel: RoomChannel; readonly text: string; readonly key: RoomMessageKey }

export type RoomsConfig = { readonly url: string; readonly token: Redacted.Redacted }

const Refusal = Schema.Struct({ message: Schema.String })

const timeout = Duration.seconds(20)

const refusal = (detail: string) => new RoomsError({ detail })

const reasonOf = (status: number, body: unknown): string =>
  Option.match(Schema.decodeUnknownOption(Refusal)(body), {
    onNone: () => `answered ${status}`,
    onSome: (refused) => refused.message
  })

export class Rooms extends Context.Service<Rooms, { post(message: RoomMessage): Effect.Effect<void, RoomsError> }>()(
  "tether/server/Rooms"
) {
  static readonly layer = (config: RoomsConfig) =>
    Layer.effect(
      Rooms,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient

        const post = Effect.fn("Rooms.post")(function* (message: RoomMessage) {
          yield* Effect.annotateCurrentSpan({ "rooms.channel": message.channel, "rooms.key": message.key })
          const answer = yield* HttpClientRequest.post(`${config.url}/apps/rooms/post`).pipe(
            HttpClientRequest.bearerToken(Redacted.value(config.token)),
            HttpClientRequest.setHeader("x-sth-mcp-call-id", message.key),
            HttpClientRequest.bodyJsonUnsafe({ channel: message.channel, text: message.text }),
            http.execute,
            Effect.flatMap((response) =>
              Effect.map(
                Effect.orElseSucceed(response.json, () => null),
                (body) => ({ status: response.status, body })
              )
            ),
            Effect.timeout(timeout),
            Effect.mapError((error) => refusal(error.message))
          )
          if (answer.status >= 300) return yield* refusal(reasonOf(answer.status, answer.body))
        })

        return Rooms.of({ post })
      })
    )

  static readonly none = Layer.succeed(Rooms, Rooms.of({ post: () => Effect.void }))
}
