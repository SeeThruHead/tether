import { Effect, Option, type Schema } from "effect"
import { WorkflowEngine } from "effect/workflow"
import { type AttemptEnd, RunsRepo } from "./RunsRepo.ts"

export type StepStatus = "running" | "done" | "accepted" | "failed"

export const recordStep = (step: {
  readonly name: string
  readonly status: StepStatus
  readonly ms: number
  readonly detail: string
  readonly output: unknown
  readonly startedAt: number
}) =>
  Effect.gen(function* () {
    const repo = yield* RunsRepo
    const instance = yield* WorkflowEngine.WorkflowInstance
    const span = yield* Effect.orDie(Effect.currentSpan)
    yield* repo.step({
      ...step,
      runId: instance.executionId,
      traceId: span.traceId,
      spanId: span.spanId
    })
  }).pipe(Effect.catch((error) => Effect.logWarning(error.message)))

export const startAttempt = (step: string, input: Schema.Json | undefined, startedAt: number) =>
  Effect.gen(function* () {
    const repo = yield* RunsRepo
    const instance = yield* WorkflowEngine.WorkflowInstance

    return yield* Effect.asSome(repo.attemptStart({ runId: instance.executionId, step, input, startedAt }))
  }).pipe(Effect.catch((error) => Effect.as(Effect.logWarning(error.message), Option.none<number>())))

export const endAttempt = (
  step: string,
  attempt: Option.Option<number>,
  end: Omit<AttemptEnd, "runId" | "step" | "n">
) =>
  Option.match(attempt, {
    onNone: () => Effect.void,
    onSome: (n) =>
      Effect.gen(function* () {
        const repo = yield* RunsRepo
        const instance = yield* WorkflowEngine.WorkflowInstance
        yield* repo.attemptEnd({ ...end, runId: instance.executionId, step, n })
      }).pipe(Effect.catch((error) => Effect.logWarning(error.message)))
  })
