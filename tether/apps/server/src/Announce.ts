import { Array, DateTime, Duration, Effect, Layer, Option, Predicate, Result, Schedule } from "effect"
import { firstLine, targetOf } from "./Morning.ts"
import { type RoomAgent, type RoomChannel, RoomMessageKey, Rooms, type RoomsError } from "./Rooms.ts"
import { AnnouncedTo, type FailedRun, RunsRepo } from "./RunsRepo.ts"

export type AnnounceOptions = {
  readonly channel: RoomChannel
  readonly mention: RoomAgent
  readonly console: string
  readonly every: Duration.Duration
  readonly lookBack: Duration.Duration
}

const longestWait = Duration.minutes(10)

export const failureText = (run: FailedRun, options: Pick<AnnounceOptions, "mention" | "console">): string => {
  const step = run.failed_step === null ? "" : `, step ${run.failed_step}`
  const why = firstLine(run.error ?? "failed without saying why")

  return `@${options.mention} tether run failed: ${run.workflow}${targetOf(run)}${step}: ${why} ${options.console}/console/runs/${run.id}`
}

const markOf = (channel: RoomChannel) => AnnouncedTo.make(`#${channel}`)

const announceOne = Effect.fnUntraced(function* (options: AnnounceOptions, run: FailedRun) {
  const repo = yield* RunsRepo
  const rooms = yield* Rooms
  const mark = markOf(options.channel)

  const posted = yield* Effect.result(
    rooms.post({
      channel: options.channel,
      text: failureText(run, options),
      key: RoomMessageKey.make(`tether:failed:${run.id}`)
    })
  )

  if (Result.isSuccess(posted)) {
    yield* repo.eventOnce(run.id, "announced", mark)

    return Option.none<RoomsError>()
  }

  const error = posted.failure
  yield* Effect.logWarning(`could not announce failed run ${run.id}: ${error.message}`)

  if (error.retryable) return Option.some(error)
  yield* repo.eventOnce(run.id, "announce refused", `${mark}: ${error.detail}`)

  return Option.none<RoomsError>()
})

export const announceFailures = Effect.fn("Announce.failures")(function* (options: AnnounceOptions, from: Date) {
  const failed = yield* (yield* RunsRepo).unannounced(markOf(options.channel), from)
  const transient = yield* Effect.forEach(failed, (run) => announceOne(options, run))
  const first = Array.head(Array.getSomes(transient))

  if (Option.isSome(first)) return yield* first.value
})

const backoff = (every: Duration.Duration) => Schedule.min([Schedule.exponential(every), Schedule.spaced(longestWait)])

export const FailedRunAnnouncer = (options: AnnounceOptions) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const now = yield* DateTime.now
      const from = DateTime.toDateUtc(DateTime.subtractDuration(now, options.lookBack))
      yield* Effect.forkScoped(
        announceFailures(options, from).pipe(
          Effect.retry({
            schedule: backoff(options.every),
            while: (error) => Predicate.isTagged(error, "RoomsError")
          }),
          Effect.catch((error) => Effect.logWarning(`could not announce failed runs: ${error.message}`)),
          Effect.repeat(Schedule.spaced(options.every))
        )
      )
    })
  )
