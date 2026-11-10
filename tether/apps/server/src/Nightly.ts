import { Array, Clock, DateTime, Effect, Layer, Schedule, Schema, String } from "effect"
import { Forges, type Repo } from "./Forge.ts"
import type { TimeZone } from "./Ids.ts"
import { RunsRepo } from "./RunsRepo.ts"
import { isReviewOf, Review, reviewRequest } from "./workflows/Review.ts"

export type NightlyOptions = {
  readonly repos: ReadonlyArray<Repo>
  readonly model: string
  readonly cron: string
  readonly timeZone: TimeZone
  readonly checkInSeconds: number
  readonly checkIns: number
}

const RequestOf = Schema.fromJsonString(Schema.Struct({ requestId: Schema.String }))

const earlierReviews = Effect.fnUntraced(function* (repo: Repo, tonight: string) {
  const unfinished = yield* (yield* RunsRepo).unfinished("Review")
  const requests = yield* Effect.forEach(unfinished, (run) =>
    Effect.map(Schema.decodeEffect(RequestOf)(run.input), (input) => ({ id: run.id, requestId: input.requestId }))
  )
  return Array.filter(requests, (run) => isReviewOf(repo, run.requestId) && run.requestId !== tonight)
})

const supersede = Effect.fnUntraced(function* (repo: Repo, runId: string) {
  const forge = (yield* Forges).get("gitea")
  const open = yield* forge.openPulls(repo)
  const pulls = Array.filter(open, (pull) => String.includes(`tether run ${runId}`)(pull.body ?? ""))
  yield* Effect.forEach(
    pulls,
    (pull) =>
      Effect.andThen(
        forge.comment(
          repo,
          pull.number,
          "Superseded by tonight's architecture review, which starts from current main."
        ),
        forge.closePull(repo, pull.number)
      ),
    { discard: true }
  )
  yield* Effect.logInfo(`superseded review run ${runId} of ${repo.owner}/${repo.repo}`)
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
      const tonight = reviewRequest(repo, day)
      const earlier = yield* earlierReviews(repo, tonight)
      yield* Effect.forEach(
        earlier,
        (run) =>
          supersede(repo, run.id).pipe(
            Effect.catch((error) => Effect.logWarning(`could not supersede review run ${run.id}: ${error.message}`))
          ),
        { discard: true }
      )
      yield* Review.execute(
        {
          requestId: tonight,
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
