import { DateTime, Effect, Option, Schedule, Schema } from "effect"

export const TimeZone = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((zone: string) => Option.isSome(DateTime.zoneMakeNamed(zone)) || "not an IANA time zone")
  ),
  Schema.brand("TimeZone")
)

export type TimeZone = typeof TimeZone.Type

export const onCron =
  (cron: string, timeZone: TimeZone) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.schedule(effect, Schedule.cron(cron, timeZone))
