import { BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Duration, Effect, Layer, Option, Predicate, Random, Ref } from "effect"
import { type AnnounceOptions, announceFailures } from "./Announce.ts"
import { RoomAgent, type RoomMessage, RoomChannel, Rooms, RoomsError } from "./Rooms.ts"
import { RunsRepo } from "./RunsRepo.ts"
import { runsRepo } from "./testing.fixtures.ts"

const options: AnnounceOptions = {
  channel: RoomChannel.make("homelab"),
  mention: RoomAgent.make("chief-of-staff"),
  console: "https://tether.example",
  every: Duration.seconds(30),
  lookBack: Duration.minutes(15)
}

const database = runsRepo.pipe(Layer.provide([BunServices.layer, BunCrypto.layer]))

const recording = (posts: Ref.Ref<ReadonlyArray<RoomMessage>>) =>
  Layer.succeed(Rooms, Rooms.of({ post: (message) => Ref.update(posts, (all) => [...all, message]) }))

const failing = (error: RoomsError) => Layer.succeed(Rooms, Rooms.of({ post: () => Effect.fail(error) }))

const failedRun = Effect.fnUntraced(function* (error: string) {
  const repo = yield* RunsRepo
  const id = `announce-${yield* Random.nextIntBetween(0, 1_000_000_000)}`
  const now = yield* DateTime.now
  yield* repo.start({
    id,
    workflow: "Change",
    trigger: "watch",
    input: { owner: "sth", repo: "tether", number: 12 },
    traceId: "trace"
  })
  yield* repo.step({
    runId: id,
    name: "agent: change",
    status: "failed",
    ms: 10,
    detail: error,
    output: null,
    traceId: "trace",
    spanId: "span",
    startedAt: DateTime.toEpochMillis(now)
  })
  yield* repo.finish(id, { status: "failed", output: null, error })

  return id
})

const recently = Effect.map(DateTime.now, (now) => DateTime.toDateUtc(DateTime.subtractDuration(now, "1 minute")))

describe("announceFailures", () => {
  it.live(
    "posts each failed run once, with its repo, failing step, error line and link, mentioning chief-of-staff",
    () =>
      Effect.gen(function* () {
        const posts = yield* Ref.make<ReadonlyArray<RoomMessage>>([])
        const id = yield* failedRun("tests failed\n  at src/x.ts:3\nAssertionError: expected 2 to be 3")
        const from = yield* recently

        yield* announceFailures(options, from).pipe(Effect.provide(recording(posts)))
        yield* announceFailures(options, from).pipe(Effect.provide(recording(posts)))
        const mine = (yield* Ref.get(posts)).filter((post) => post.key === `tether:failed:${id}`)
        const found = yield* (yield* RunsRepo).find(id)
        const events = Option.match(found, { onNone: () => [], onSome: (run) => run.events })

        expect(mine.map((post) => post.text)).toEqual([
          `@chief-of-staff tether run failed: Change sth/tether#12, step agent: change: tests failed: AssertionError: expected 2 to be 3 https://tether.example/console/runs/${id}`
        ])
        expect(mine[0]?.channel).toBe("homelab")
        expect(events.filter((event) => event.kind === "announced").map((event) => event.detail)).toEqual(["#homelab"])
      }).pipe(Effect.provide(database))
  )

  it.live("fails the pass when the rooms are down, so it backs off, and posts the run once they are back", () =>
    Effect.gen(function* () {
      const posts = yield* Ref.make<ReadonlyArray<RoomMessage>>([])
      const id = yield* failedRun("box went away")
      const from = yield* recently
      const down = failing(new RoomsError({ detail: "answered 503", status: 503, retryable: true }))

      const failed = yield* Effect.flip(announceFailures(options, from).pipe(Effect.provide(down)))
      yield* announceFailures(options, from).pipe(Effect.provide(recording(posts)))
      const mine = (yield* Ref.get(posts)).filter((post) => post.key === `tether:failed:${id}`)

      expect(Predicate.isTagged(failed, "RoomsError") && failed.retryable).toBe(true)
      expect(mine).toHaveLength(1)
    }).pipe(Effect.provide(database))
  )

  it.live("records a refusal that cannot succeed on the run and does not try that run again", () =>
    Effect.gen(function* () {
      const posts = yield* Ref.make<ReadonlyArray<RoomMessage>>([])
      const id = yield* failedRun("box went away")
      const from = yield* recently

      const refusing = failing(
        new RoomsError({ detail: "There is no channel #homelab.", status: 422, retryable: false })
      )

      yield* announceFailures(options, from).pipe(Effect.provide(refusing))
      yield* announceFailures(options, from).pipe(Effect.provide(recording(posts)))
      const mine = (yield* Ref.get(posts)).filter((post) => post.key === `tether:failed:${id}`)
      const found = yield* (yield* RunsRepo).find(id)
      const events = Option.match(found, { onNone: () => [], onSome: (run) => run.events })

      expect(mine).toEqual([])
      expect(events.filter((event) => event.kind === "announce refused").map((event) => event.detail)).toEqual([
        "#homelab: There is no channel #homelab."
      ])
    }).pipe(Effect.provide(database))
  )
})
