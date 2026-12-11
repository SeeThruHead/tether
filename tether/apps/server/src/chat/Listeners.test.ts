import { describe, expect, it } from "@effect/vitest"
import { BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { Effect, Layer, Option, Queue, Redacted, Ref, Schedule, Schema, String } from "effect"
import { HttpBody, HttpClient, HttpClientResponse } from "effect/http"
import { Socket } from "effect/socket"
import { WorkflowEngine } from "effect/workflow"
import { fakeAgent, fakeBoxes, Recorded, runsRepo } from "../testing.fixtures.ts"
import { ReplyLayer } from "../workflows/Reply.ts"
import { Chat } from "./Chat.ts"
import { ChatListeners } from "./Listeners.ts"

const Json = Schema.fromJsonString(Schema.Any)

const decoder = new TextDecoder()

const encode = (value: unknown) => Schema.encodeEffect(Json)(value).pipe(Effect.orDie)

const gateway = (frames: ReadonlyArray<unknown>) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const texts = yield* Effect.forEach(frames, (frame) =>
        frame instanceof Uint8Array || String.isString(frame) ? Effect.succeed(frame) : encode(frame)
      )

      const received = yield* Queue.unbounded<string>()
      const open = yield* Queue.unbounded<{ readonly close: (code: number, reason: string) => void }>()

      const server = Bun.serve({
        port: 0,
        fetch: (request, bun) => (bun.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
        websocket: {
          open: (socket): void => {
            texts.forEach((text) => socket.send(text))
            Queue.offerUnsafe(open, socket)
          },
          message: (_, message): void => {
            Queue.offerUnsafe(received, String.isString(message) ? message : decoder.decode(message))
          }
        }
      })

      const hangUp = Effect.flatMap(Queue.take(open), (socket) =>
        Effect.sync(() => socket.close(4000, "session timed out"))
      )

      return { url: `ws://localhost:${server.port}`, received, server, hangUp }
    }),
    ({ server }) =>
      Effect.sync(() => {
        void server.stop(true)
      })
  )

const chatApi = (socketUrl: string, posts: Ref.Ref<ReadonlyArray<string>>) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make(
      Effect.fnUntraced(function* (request) {
        const body = request.body instanceof HttpBody.Uint8Array ? decoder.decode(request.body.body) : ""
        yield* Ref.update(posts, (all) => [...all, `${request.url} ${body}`])

        const answer = String.endsWith("apps.connections.open")(request.url)
          ? { ok: true, url: socketUrl }
          : { ok: true }

        const encoded = yield* encode(answer)

        return HttpClientResponse.fromWeb(
          request,
          new Response(encoded, { headers: { "content-type": "application/json" } })
        )
      })
    )
  )

const listening = (
  config: { readonly slack: Option.Option<string>; readonly discord: Option.Option<string> },
  posts: Ref.Ref<ReadonlyArray<string>>,
  socketUrl: string
) => {
  const chat = Chat.layer({
    slack: {
      api: "http://slack.test/api",
      bot: Option.some(Redacted.make("xoxb")),
      app: Option.map(config.slack, Redacted.make)
    },
    discord: { api: "http://discord.test/api", token: Option.some(Redacted.make("bot")), gateway: config.discord },
    intercom: { api: "http://intercom.test", token: Option.none() }
  }).pipe(Layer.provide(chatApi(socketUrl, posts)))

  const reply = ReplyLayer.pipe(Layer.provide(Layer.mergeAll(chat, fakeBoxes, fakeAgent, runsRepo)))

  return ChatListeners("gpt-6-luna").pipe(
    Layer.provideMerge(Layer.mergeAll(reply, chat, runsRepo, Socket.layerWebSocketConstructorGlobal)),
    Layer.provideMerge(WorkflowEngine.layerMemory),
    Layer.provideMerge(Recorded.layer),
    Layer.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layer))
  )
}

const posted = (posts: Ref.Ref<ReadonlyArray<string>>, part: string) =>
  Ref.get(posts).pipe(
    Effect.map((all) => all.filter(String.includes(part))),
    Effect.filterOrFail(
      (found) => found.length > 0,
      () => "not yet"
    ),
    Effect.retry({ times: 200, schedule: Schedule.spaced("100 millis") }),
    Effect.orDie
  )

describe("chat listeners", () => {
  it.live("answers a Slack mention and a direct message over Socket Mode, acknowledging each envelope", () =>
    Effect.gen(function* () {
      const posts = yield* Ref.make<ReadonlyArray<string>>([])

      const slack = yield* gateway([
        { type: "hello" },
        {
          type: "events_api",
          envelope_id: "e1",
          payload: {
            event: { type: "app_mention", text: "<@U0T> check https://github.com/acme/shop", channel: "C1", ts: "1.0" }
          }
        },
        {
          type: "events_api",
          envelope_id: "e2",
          payload: { event: { type: "message", text: "dm me", channel: "D1", ts: "2.0", channel_type: "im" } }
        },
        {
          type: "events_api",
          envelope_id: "e3",
          payload: { event: { type: "message", text: "from a bot", channel: "C1", ts: "3.0", bot_id: "B1" } }
        },
        {
          type: "events_api",
          envelope_id: "e4",
          payload: { event: { type: "message", text: "chatter", channel: "C1", ts: "4.0", thread_ts: "1.0" } }
        },
        new TextEncoder().encode(
          '{"type":"events_api","envelope_id":"e5","payload":{"event":{"type":"message","channel":"D2","ts":"5.0","channel_type":"im"}}}'
        ),
        "not json",
        { type: "disconnect" }
      ])

      const replies = yield* Effect.gen(function* () {
        const mention = yield* posted(posts, "answer to: check https://github.com/acme/shop")
        const dm = yield* posted(posts, "answer to: dm me")
        const acks = yield* Effect.all([Queue.take(slack.received), Queue.take(slack.received)])
        const recorded = yield* Recorded
        yield* Ref.get(recorded.boxes).pipe(
          Effect.filterOrFail(
            (all) => all.filter(String.startsWith("close")).length >= 3,
            () => "not yet"
          ),
          Effect.retry({ times: 200, schedule: Schedule.spaced("100 millis") }),
          Effect.orDie
        )
        yield* Effect.sleep("300 millis")
        const commands = yield* Ref.get(recorded.commands)

        return { mention, dm, acks, commands }
      }).pipe(Effect.provide(listening({ slack: Option.some("xapp"), discord: Option.none() }, posts, slack.url)))

      const all = yield* Ref.get(posts)

      expect(replies.acks).toEqual(['{"envelope_id":"e1"}', '{"envelope_id":"e2"}'])
      expect(replies.mention[0]).toContain('"thread_ts":"1.0"')
      expect(replies.commands.some(String.includes("git clone -q https://github.com/acme/shop repo"))).toBe(true)
      expect(all.some(String.includes("from a bot"))).toBe(false)
      expect(all.some(String.includes("reactions.add"))).toBe(true)
    }).pipe(Effect.scoped)
  )

  it.live("identifies to the Discord gateway, beats its heart, and answers mentions and direct messages only", () =>
    Effect.gen(function* () {
      const posts = yield* Ref.make<ReadonlyArray<string>>([])

      const discord = yield* gateway([
        { op: 10, s: null, t: null, d: { heartbeat_interval: 30 } },
        { op: 0, s: 1, t: "READY", d: { user: { id: "99" } } },
        {
          op: 0,
          s: 2,
          t: "MESSAGE_CREATE",
          d: { id: "m1", channel_id: "c1", content: "bots talk", guild_id: "g", author: { bot: true }, mentions: [] }
        },
        {
          op: 0,
          s: 3,
          t: "MESSAGE_CREATE",
          d: { id: "m2", channel_id: "c1", content: "not for you", guild_id: "g", author: {}, mentions: [] }
        },
        {
          op: 0,
          s: 4,
          t: "MESSAGE_CREATE",
          d: {
            id: "m3",
            channel_id: "c1",
            content: "<@99> hello there",
            guild_id: "g",
            author: {},
            mentions: [{ id: "99" }]
          }
        },
        {
          op: 0,
          s: 5,
          t: "MESSAGE_CREATE",
          d: { id: "m4", channel_id: "dm", content: "psst", author: {}, mentions: [] }
        },
        { op: 0, s: 6, t: "GUILD_CREATE", d: {} },
        "not json"
      ])

      const seen = yield* Effect.gen(function* () {
        yield* posted(posts, "answer to: hello there")
        yield* posted(posts, "answer to: psst")
        yield* discord.hangUp
        yield* Effect.sleep("300 millis")
        const first = yield* Queue.take(discord.received)
        const second = yield* Queue.take(discord.received)

        return [first, second]
      }).pipe(
        Effect.provide(listening({ slack: Option.none(), discord: Option.some(discord.url) }, posts, discord.url))
      )

      const all = yield* Ref.get(posts)

      expect(seen.some(String.includes('"op":2'))).toBe(true)
      expect(seen.some(String.includes('"op":1'))).toBe(true)
      expect(all.some(String.includes("not for you"))).toBe(false)
      expect(all.some(String.includes("bots talk"))).toBe(false)
    }).pipe(Effect.scoped)
  )

  it.live("starts no session without a Slack app token or a Discord gateway", () =>
    Effect.gen(function* () {
      const posts = yield* Ref.make<ReadonlyArray<string>>([])
      yield* Effect.provide(
        Effect.sleep("20 millis"),
        listening({ slack: Option.none(), discord: Option.none() }, posts, "ws://unused")
      )

      const sentPosts = yield* Ref.get(posts)
      expect(sentPosts).toEqual([])
    }).pipe(Effect.scoped)
  )
})
