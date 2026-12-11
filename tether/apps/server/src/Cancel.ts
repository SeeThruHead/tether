import { RunFailed } from "@tether/client"
import { Effect, Option, Record, Schedule } from "effect"
import { type Workflow, WorkflowEngine } from "effect/workflow"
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

const workflows: Record.ReadonlyRecord<string, Workflow.Any> = {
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

type Run = Option.Option.Value<Effect.Success<ReturnType<RunsRepo["Service"]["find"]>>>

const ended = (found: Run) => found.run.status !== "running"

const started = (found: Run) =>
  ended(found) || found.events.some((event) => event.kind === "started" || event.kind === "resumed")

const latestRun = Effect.fnUntraced(function* (runId: string) {
  const repo = yield* RunsRepo

  return yield* repo.find(runId).pipe(Effect.mapError((error) => refused(error.message)))
})

const awaitRun = (runId: string, until: (found: Run) => boolean) =>
  latestRun(runId).pipe(
    Effect.repeat({ schedule: Schedule.spaced("200 millis"), times: 300, until: Option.exists(until) })
  )

const endedStatus = Effect.fnUntraced(function* (runId: string) {
  const found = yield* awaitRun(runId, ended)

  if (!Option.exists(found, ended))
    return yield* refused(`run ${runId} was told to stop but is still running after a minute`)

  return Option.match(found, { onNone: () => "missing", onSome: ({ run }) => run.status })
})

const interruptOnce = Effect.fnUntraced(function* (workflow: Workflow.Any, runId: string) {
  const engine = yield* WorkflowEngine.WorkflowEngine
  yield* awaitRun(runId, started)
  yield* engine.interruptUnsafe(workflow, runId)
})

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
  const first = yield* repo.cancelling(run.id, request.reason).pipe(Effect.mapError((error) => refused(error.message)))

  if (first) yield* interruptOnce(workflow.value, run.id)
  const status = yield* endedStatus(run.id)

  if (status !== "cancelled") return yield* refused(`run ${run.id} ended ${status} before the cancel reached it`)

  return { runId: run.id, workflow: run.workflow }
})
