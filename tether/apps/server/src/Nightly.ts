import { Array, Clock, DateTime, Effect, Layer, Schedule, Schema } from "effect"
import type { Repo } from "./Forge.ts"
import { RunsRepo } from "./RunsRepo.ts"
import { isReviewOf, Review, reviewRequest } from "./workflows/Review.ts"

export type NightlyOptions = {
  readonly repos: ReadonlyArray<Repo>
  readonly model: string
  readonly cron: string
  readonly timeZone: string
  readonly checkInSeconds: number
  readonly checkIns: number
}

const RequestOf = Schema.fromJsonString(Schema.Struct({ requestId: Schema.String }))

const stillGoing = Effect.fnUntraced(function* (repo: Repo) {
  const unfinished = yield* (yield* RunsRepo).unfinished("Review")
  const requests = yield* Effect.forEach(unfinished, (run) => Schema.decodeEffect(RequestOf)(run.input))
  return Array.some(requests, (input) => isReviewOf(repo, input.requestId))
})

const today = Effect.fnUntraced(function* (timeZone: string) {
  const now = yield* Clock.currentTimeMillis
  const zoned = DateTime.makeZonedUnsafe(now, { timeZone })
  return DateTime.formatIsoDate(zoned)
})

export const startReviews = Effect.fn("Nightly.startReviews")(function* (options: NightlyOptions, on?: string) {
  const day = on ?? (yield* today(options.timeZone))
  yield* Effect.forEach(
    options.repos,
    Effect.fnUntraced(function* (repo) {
      if (yield* stillGoing(repo))
        return yield* Effect.logInfo(
          `last night's review of ${repo.owner}/${repo.repo} is still going; not starting another`
        )
      yield* Review.execute(
        {
          requestId: reviewRequest(repo, day),
          forge: "gitea",
          owner: repo.owner,
          repo: repo.repo,
          model: options.model,
          checkInSeconds: options.checkInSeconds,
          checkIns: options.checkIns
        },
        { discard: true }
      )
    }),
    { discard: true }
  )
})

export const NightlyReviews = (options: NightlyOptions) =>
  Layer.effectDiscard(
    Effect.forkScoped(
      startReviews(options).pipe(
        Effect.ignoreCause({ log: "Warn" }),
        Effect.schedule(Schedule.cron(options.cron, options.timeZone))
      )
    )
  )
