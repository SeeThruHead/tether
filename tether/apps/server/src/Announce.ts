import { DateTime, Duration, Effect, Layer, Schedule } from "effect"
import { firstLine, targetOf } from "./Morning.ts"
import { type RoomChannel, RoomMessageKey, Rooms } from "./Rooms.ts"
import { type FailedRun, RunsRepo } from "./RunsRepo.ts"

export type AnnounceOptions = {
  readonly channel: RoomChannel
  readonly mention: string
  readonly console: string
  readonly every: Duration.Input
  readonly lookBack: Duration.Input
}

export const failureText = (run: FailedRun, options: Pick<AnnounceOptions, "mention" | "console">): string => {
  const step = run.failed_step === null ? "" : `, step ${run.failed_step}`
  const why = firstLine(run.error ?? "failed without saying why")
  return `@${options.mention} tether run failed: ${run.workflow}${targetOf(run)}${step}: ${why} ${options.console}/console/runs/${run.id}`
}

const markOf = (channel: RoomChannel) => `#${channel}`

export const announceFailures = Effect.fn("Announce.failures")(function* (options: AnnounceOptions, from: Date) {
  const repo = yield* RunsRepo
  const rooms = yield* Rooms
  const mark = markOf(options.channel)
  const failed = yield* repo.unannounced(mark, from)
  yield* Effect.forEach(
    failed,
    (run) =>
      rooms
        .post({
          channel: options.channel,
          text: failureText(run, options),
          key: RoomMessageKey.make(`tether:failed:${run.id}`)
        })
        .pipe(
          Effect.andThen(repo.eventOnce(run.id, "announced", mark)),
          Effect.catch((error) => Effect.logWarning(`could not announce failed run ${run.id}: ${error.message}`))
        ),
    { discard: true }
  )
})

export const FailedRunAnnouncer = (options: AnnounceOptions) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const now = yield* DateTime.now
      const from = DateTime.toDateUtc(DateTime.subtractDuration(now, options.lookBack))
      yield* Effect.forkScoped(
        announceFailures(options, from).pipe(
          Effect.catch((error) => Effect.logWarning(`could not list failed runs to announce: ${error.message}`)),
          Effect.repeat(Schedule.spaced(options.every))
        )
      )
    })
  )
