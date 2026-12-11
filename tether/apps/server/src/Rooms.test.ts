import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Redacted, Ref } from "effect"
import { HttpBody, HttpClient, HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { RoomChannel, RoomMessageKey, Rooms, roomsTokenOf } from "./Rooms.ts"

type Seen = {
  readonly url: string
  readonly authorization: string
  readonly callId: string
  readonly body: unknown
}

const bodyOf = (request: HttpClientRequest.HttpClientRequest): unknown =>
  request.body instanceof HttpBody.Uint8Array ? JSON.parse(new TextDecoder().decode(request.body.body)) : null

const fold = (seen: Ref.Ref<ReadonlyArray<Seen>>, answer: string, status = 200) =>
  HttpClient.make((request) =>
    Effect.as(
      Ref.update(seen, (all) => [
        ...all,
        {
          url: request.url,
          authorization: request.headers["authorization"] ?? "",
          callId: request.headers["x-sth-mcp-call-id"] ?? "",
          body: bodyOf(request)
        }
      ]),
      HttpClientResponse.fromWeb(request, new Response(answer, { status }))
    )
  )

const posting = (client: HttpClient.HttpClient) =>
  Effect.gen(function* () {
    return yield* (yield* Rooms).post({
      channel: RoomChannel.make("homelab"),
      text: "@chief-of-staff tether run failed",
      key: RoomMessageKey.make("tether:failed:run-1")
    })
  }).pipe(
    Effect.provide(
      Rooms.layer({ url: "http://sth-fold:3000", token: roomsTokenOf(Redacted.make("rooms-token")) }).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, client))
      )
    )
  )

describe("Rooms", () => {
  it.effect(
    "posts to the rooms app with tether's own token and one call id per message, so a retry is stored once",
    () =>
      Effect.gen(function* () {
        const seen = yield* Ref.make<ReadonlyArray<Seen>>([])

        yield* posting(fold(seen, '{"post":"p-1"}'))
        const calls = yield* Ref.get(seen)

        expect(calls).toEqual([
          {
            url: "http://sth-fold:3000/apps/rooms/post",
            authorization: "Bearer rooms-token",
            callId: "tether:failed:run-1",
            body: { channel: "homelab", text: "@chief-of-staff tether run failed" }
          }
        ])
      })
  )

  it.effect("fails with what the rooms said when they refuse the post", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])
      const answer = '{"_tag":"Refused","message":"There is no channel #homelab."}'

      const failed = yield* Effect.flip(posting(fold(seen, answer, 422)))

      expect(failed.message).toBe("the agent rooms did not take the message: There is no channel #homelab.")
      expect([failed.status, failed.retryable]).toEqual([422, false])
    })
  )

  it.effect("fails with the status when the answer says nothing readable", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])

      const failed = yield* Effect.flip(posting(fold(seen, "bad gateway", 502)))

      expect(failed.message).toBe("the agent rooms did not take the message: answered 502")
      expect([failed.status, failed.retryable]).toEqual([502, true])
    })
  )

  it.effect("treats a wrong address or token as worth retrying, since it is tether's setup and not the message", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([])

      const missing = yield* Effect.flip(posting(fold(seen, '{"error":"not found"}', 404)))
      const unauthorized = yield* Effect.flip(posting(fold(seen, '{"_tag":"Unauthorized","message":"no"}', 401)))

      expect([missing.retryable, unauthorized.retryable]).toEqual([true, true])
    })
  )

  it.effect("fails when sth-fold cannot be reached", () =>
    Effect.gen(function* () {
      const unreachable = HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, description: "connection refused" })
          })
        )
      )

      const failed = yield* Effect.flip(posting(unreachable))

      expect([failed.status, failed.retryable]).toEqual([null, true])
      expect(failed.cause).toBeInstanceOf(HttpClientError.HttpClientError)
    })
  )
})
