import { Context, Duration, Effect, Layer, Option, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

export const RoomChannel = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  Schema.brand("RoomChannel")
)

export type RoomChannel = typeof RoomChannel.Type

export const RoomAgent = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9._-]+$/)),
  Schema.brand("RoomAgent")
)

export type RoomAgent = typeof RoomAgent.Type

export const RoomMessageKey = Schema.String.pipe(Schema.brand("RoomMessageKey"))

export type RoomMessageKey = typeof RoomMessageKey.Type

export const RoomsToken = Schema.String.pipe(Schema.brand("RoomsToken"))

export type RoomsToken = typeof RoomsToken.Type

export class RoomsError extends Schema.TaggedError<RoomsError, { readonly brand: unique symbol }>()("RoomsError", {
  detail: Schema.String,
  status: Schema.NullOr(Schema.Finite),
  retryable: Schema.Boolean,
  cause: Schema.optionalKey(Schema.Defect())
}) {
  override get message() {
    return `the agent rooms did not take the message: ${this.detail}`
  }
}

export type RoomMessage = { readonly channel: RoomChannel; readonly text: string; readonly key: RoomMessageKey }

export type RoomsConfig = { readonly url: string; readonly token: Redacted.Redacted<RoomsToken> }

const Refusal = Schema.Struct({ message: Schema.String })

const timeout = Duration.seconds(20)

const setupProblems: ReadonlyArray<number> = [401, 403, 404, 408, 429]

const retryableStatus = (status: number) => status >= 500 || setupProblems.includes(status)

const unreachable = (cause: { readonly message: string }) =>
  new RoomsError({ detail: cause.message, status: null, retryable: true, cause })

const refused = (status: number, body: Schema.Json) =>
  new RoomsError({
    detail: Option.match(Schema.decodeUnknownOption(Refusal)(body), {
      onNone: () => `answered ${status}`,
      onSome: (refusal) => refusal.message
    }),
    status,
    retryable: retryableStatus(status)
  })

export const roomsTokenOf = (secret: Redacted.Redacted): Redacted.Redacted<RoomsToken> =>
  Redacted.make(RoomsToken.make(Redacted.value(secret)))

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
                Effect.orElseSucceed(HttpClientResponse.schemaBodyJson(Schema.Json)(response), () => null),
                (body) => ({ status: response.status, body })
              )
            ),
            Effect.timeout(timeout),
            Effect.mapError(unreachable)
          )

          if (answer.status >= 300) return yield* refused(answer.status, answer.body)
        })

        return Rooms.of({ post })
      })
    )

  static readonly none = Layer.succeed(Rooms, Rooms.of({ post: () => Effect.void }))
}
