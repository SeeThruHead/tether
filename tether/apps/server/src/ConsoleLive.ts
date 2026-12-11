import { AttemptView, ConsoleRpcs, type RunDetail, type RunSummary } from "@tether/client"
import { Effect, Option, Predicate, Schema, Stream } from "effect"
import { type AttemptRow, type RunRow, RunsRepo } from "./RunsRepo.ts"

const parse = (text: string | null): unknown =>
  text === null ? null : Option.getOrNull(Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text))

const field = (value: unknown, key: string): unknown =>
  Predicate.isObject(value) && key in value ? value[key] : undefined

export const summaryOf = (run: RunRow): string => {
  const output = parse(run.output)
  const answer = field(output, "answer") ?? field(output, "reason") ?? field(output, "ended")
  const labels = field(output, "labels")

  if (Predicate.isString(answer)) return answer

  if (Array.isArray(labels)) return `labels: ${labels.join(", ")}`

  if (run.error !== null) return run.error
  const input = parse(run.input)
  const prompt = field(input, "prompt") ?? field(input, "request") ?? field(input, "repo") ?? field(input, "key")

  return Predicate.isString(prompt) ? prompt : ""
}

const summary = (run: RunRow): RunSummary => ({
  id: run.id,
  workflow: run.workflow,
  trigger: run.trigger,
  status: run.status,
  startedAt: run.started_at.getTime(),
  endedAt: run.ended_at === null ? null : run.ended_at.getTime(),
  steps: run.steps,
  cost: run.cost,
  resumes: run.resumes,
  latest: run.latest,
  summary: summaryOf(run)
})

const decodeAttempt = Schema.decodeUnknownOption(AttemptView)

const failureWithDefaults = (failure: unknown): unknown =>
  Predicate.isObject(failure) ? { detail: null, stack: null, ...failure } : null

export const attemptOf = (row: AttemptRow): Option.Option<AttemptView> =>
  decodeAttempt({
    step: row.step,
    n: row.n,
    reason: row.reason,
    input: row.input,
    startedAt: row.started_at.getTime(),
    endedAt: row.ended_at === null ? null : row.ended_at.getTime(),
    boot: row.boot,
    status: row.status,
    output: row.output,
    failure: failureWithDefaults(parse(row.failure))
  })

const same = <A>(a: A, b: A): boolean => JSON.stringify(a) === JSON.stringify(b)

const live = <A, E>(load: Effect.Effect<A, E>) =>
  Stream.fromEffectRepeat(Effect.tap(load, () => Effect.sleep("1 second"))).pipe(Stream.changesWith(same<A>))

export const ConsoleHandlers = ConsoleRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* RunsRepo

    return {
      watchRuns: ({ query }) =>
        live(Effect.map(repo.search(query, 200), (runs) => runs.map(summary))).pipe(Stream.orDie),
      watchRun: ({ id }) =>
        live(
          Effect.map(repo.find(id), (found) =>
            Option.match(found, {
              onNone: (): RunDetail | null => null,
              onSome: ({ run, steps, events, attempts }) => ({
                run: summary(run),
                input: run.input,
                output: run.output,
                error: run.error,
                traceId: run.trace_id,
                steps: steps.map((step) => ({
                  name: step.name,
                  status: step.status,
                  ms: step.ms,
                  detail: step.detail,
                  output: step.output,
                  startedAt: step.started_at.getTime(),
                  attempts: step.attempts,
                  traceId: step.trace_id,
                  spanId: step.span_id
                })),
                attempts: attempts.flatMap((row) => Option.toArray(attemptOf(row))),
                events: events.map((event) => ({ at: event.at.getTime(), kind: event.kind, detail: event.detail }))
              })
            })
          )
        ).pipe(Stream.orDie)
    }
  })
)
