import { RunFailed } from "@tether/client"
import { Effect, Option, Record } from "effect"
import type { WorkflowEngine } from "effect/workflow"
import { RunsRepo } from "./RunsRepo.ts"
import { Ask } from "./workflows/Ask.ts"
import { Change } from "./workflows/Change.ts"
import { CodexReview } from "./workflows/CodexReview.ts"
import { Inspect } from "./workflows/Inspect.ts"
import { IssueTriage } from "./workflows/Issue.ts"
import { Label } from "./workflows/Label.ts"
import { Reply } from "./workflows/Reply.ts"
import { Review } from "./workflows/Review.ts"
import { Thread } from "./workflows/Thread.ts"
import { Triage } from "./workflows/Triage.ts"

type Interruptible = {
  readonly interrupt: (executionId: string) => Effect.Effect<void, never, WorkflowEngine.WorkflowEngine>
}

const workflows: Record.ReadonlyRecord<string, Interruptible> = {
  Ask,
  Change,
  CodexReview,
  Inspect,
  IssueTriage,
  Label,
  Reply,
  Review,
  Thread,
  Triage
}

const refused = (detail: string) => new RunFailed({ step: "cancel", detail })

export const cancelRun = Effect.fn("cancelRun")(function* (request: {
  readonly runId: string
  readonly reason: string
}) {
  const repo = yield* RunsRepo
  const found = yield* repo.find(request.runId).pipe(Effect.mapError((error) => refused(error.message)))
  if (Option.isNone(found)) return yield* refused(`there is no run ${request.runId}`)
  const run = found.value.run
  if (run.status !== "running") return yield* refused(`run ${run.id} has already ended: ${run.status}`)
  const workflow = Record.get(workflows, run.workflow)
  if (Option.isNone(workflow)) return yield* refused(`tether cannot cancel a ${run.workflow} run`)
  yield* repo.event(run.id, "cancelling", request.reason).pipe(Effect.mapError((error) => refused(error.message)))
  yield* workflow.value.interrupt(run.id)
  return { runId: run.id, workflow: run.workflow }
})
