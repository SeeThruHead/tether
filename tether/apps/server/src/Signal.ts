import { Effect, Option, Schema } from "effect"
import { DurableDeferred, type Workflow } from "effect/workflow"
import { RunsRepo } from "./RunsRepo.ts"

export const signal = Effect.fn("signal")(function* (
  workflow: Workflow.Any,
  executionId: string,
  message: { readonly text: string; readonly source: string }
) {
  const repo = yield* RunsRepo
  const fresh = yield* repo.deliver(executionId, message.text, message.source)

  if (!fresh) return false
  yield* repo.event(executionId, "message", message.text)
  const waiting = yield* repo.listening(executionId)

  if (Option.isNone(waiting)) return true

  const deferred = DurableDeferred.make(waiting.value, { success: Schema.String })
  yield* DurableDeferred.succeed(deferred, {
    token: DurableDeferred.tokenFromExecutionId(deferred, { workflow, executionId }),
    value: message.text
  })

  return true
})
