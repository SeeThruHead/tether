import type { Attempt, Execution, Failure, Group, Outcome, WfEvent } from "@effect-workflow/ui"
import { json } from "@effect-workflow/ui"
import type { AttemptView, FailureView, RunDetail, StepView } from "@tether/client"
import { Data, Predicate, String } from "effect"
import { stateOf, stepStatus } from "./view.ts"

const outcome = Data.taggedEnum<Outcome>()

const failureOf = (failure: FailureView): Failure => ({
  tag: failure.tag,
  message: failure.message,
  kind: failure.kind,
  retryable: failure.detail !== null && failure.detail["retryable"] === true,
  ...(failure.detail === null ? {} : { detail: failure.detail }),
  ...(failure.stack === null ? {} : { stack: failure.stack })
})

const outcomeOf = (attempt: AttemptView): Outcome => {
  if (attempt.failure !== null && attempt.status === "interrupted")
    return outcome.interrupted({ by: attempt.failure.message })

  if (attempt.failure !== null) return outcome.failure({ error: failureOf(attempt.failure) })

  if (attempt.status === "accepted")
    return outcome.accepted({ output: json(attempt.output), note: "failed, and the run carried on" })

  if (attempt.status === "done") return outcome.success({ output: json(attempt.output) })

  return outcome.pending()
}

const attemptOf = (attempt: AttemptView): Attempt => ({
  n: attempt.n,
  reason: attempt.reason,
  scheduledAt: attempt.startedAt,
  startedAt: attempt.startedAt,
  endedAt: attempt.endedAt,
  boot: String.slice(0, 8)(attempt.boot),
  outcome: outcomeOf(attempt)
})

const stepOutcome = (step: StepView): Outcome => {
  const status = stepStatus(step)

  if (status === "running") return outcome.pending()

  if (status === "failed")
    return outcome.failure({ error: { tag: "Failed", message: step.detail, kind: "failure", retryable: false } })

  if (status === "accepted") return outcome.accepted({ output: json(step.output), note: step.detail })

  return outcome.success({ output: json(step.output) })
}

const stepEnd = (step: StepView): number | null => (step.status === "running" ? null : step.startedAt + step.ms)

const recordedOrStep = (step: StepView, attempts: ReadonlyArray<AttemptView>): ReadonlyArray<Attempt> => {
  if (attempts.length > 0) return attempts.map(attemptOf)

  return [
    {
      n: 1,
      reason: "first",
      scheduledAt: step.startedAt,
      startedAt: step.startedAt,
      endedAt: stepEnd(step),
      boot: "",
      outcome: stepOutcome(step)
    }
  ]
}

const groupOf = (detail: RunDetail, step: StepView): Group => {
  const attempts = detail.attempts.filter((attempt) => attempt.step === step.name)
  const input = attempts.at(0)?.input ?? null

  return {
    id: step.name,
    kind: String.startsWith("agent")(step.name) ? "agent" : "activity",
    name: step.name,
    summary: step.detail,
    ...(input === null ? {} : { input: json(input) }),
    status: stepStatus(step),
    attempts: recordedOrStep(step, attempts),
    start: step.startedAt,
    end: stepEnd(step)
  }
}

export type BootSpan = { readonly id: string; readonly from: number; readonly to: number | null }

const lastSeen = (attempt: AttemptView): number => attempt.endedAt ?? attempt.startedAt

export const bootsOf = (detail: RunDetail): ReadonlyArray<BootSpan> => {
  const ids = [...new Set(detail.attempts.toSorted((a, b) => a.startedAt - b.startedAt).map((attempt) => attempt.boot))]

  return ids.map((id, index) => {
    const mine = detail.attempts.filter((attempt) => attempt.boot === id)

    return {
      id: String.slice(0, 8)(id),
      from: Math.min(...mine.map((attempt) => attempt.startedAt)),
      to: index === ids.length - 1 ? null : Math.max(...mine.map(lastSeen))
    }
  })
}

type Draft = Omit<WfEvent, "n">

const runEvents = (detail: RunDetail): ReadonlyArray<Draft> =>
  detail.events.map((event) => ({
    at: event.at,
    kind: kindOf(event.kind),
    key: { label: "Detail", value: event.detail },
    fields: { ...event }
  }))

const kindOf = (kind: string): WfEvent["kind"] => {
  if (kind === "crash drill") return "server restarted"

  if (kind === "resumed") return "resumed"

  if (kind === "failed") return "failed"

  if (kind === "finished") return "finished"

  if (kind === "waiting") return "deferred awaited"

  if (kind === "woke") return "deferred completed"

  if (kind === "message") return "message"

  return "started"
}

const endKind = (attempt: AttemptView): WfEvent["kind"] => {
  if (attempt.status === "interrupted") return "interrupted"

  if (attempt.status === "failed") return "attempt failed"

  if (attempt.status === "accepted") return "accepted failure"

  return "completed"
}

const endKey = (attempt: AttemptView): WfEvent["key"] => {
  if (attempt.failure !== null) return { label: "Failure", value: `${attempt.failure.tag}: ${attempt.failure.message}` }

  return { label: "Result", value: attempt.output ?? "null" }
}

const attemptEvents = (attempt: AttemptView): ReadonlyArray<Draft> => [
  {
    at: attempt.startedAt,
    kind: "attempt started",
    group: attempt.step,
    key: { label: "Attempt", value: `${attempt.n} · ${attempt.reason} · boot ${String.slice(0, 8)(attempt.boot)}` },
    fields: { input: json(attempt.input) }
  },
  ...(attempt.status === "running"
    ? []
    : [
        {
          at: attempt.endedAt ?? attempt.startedAt,
          kind: endKind(attempt),
          group: attempt.step,
          key: endKey(attempt),
          fields: { output: json(attempt.output), failure: attempt.failure }
        }
      ])
]

const stepEvents = (step: StepView): ReadonlyArray<Draft> => [
  { at: step.startedAt, kind: "scheduled", group: step.name, key: { label: "Step", value: step.name }, fields: {} },
  ...(step.status === "running"
    ? []
    : [
        {
          at: step.startedAt + step.ms,
          kind: endKindOf(step),
          group: step.name,
          key: { label: "Result", value: step.detail },
          fields: { output: json(step.output) }
        }
      ])
]

const endKindOf = (step: StepView): WfEvent["kind"] => {
  if (step.status === "failed") return "attempt failed"

  if (step.status === "accepted") return "accepted failure"

  return "completed"
}

export const eventsOf = (detail: RunDetail): ReadonlyArray<WfEvent> => {
  const recorded = new Set(detail.attempts.map((attempt) => attempt.step))

  const drafts: ReadonlyArray<Draft> = [
    ...runEvents(detail),
    ...detail.attempts.flatMap(attemptEvents),
    ...detail.steps.filter((step) => !recorded.has(step.name)).flatMap(stepEvents)
  ]

  return drafts.toSorted((a, b) => a.at - b.at).map((draft, index) => ({ ...draft, n: index + 1 }))
}

const resultOf = (detail: RunDetail): Pick<Execution, "result"> => {
  if (detail.error !== null) return { result: detail.error }

  if (detail.output === null) return {}

  return { result: json(detail.output) }
}

export const toExecution = (detail: RunDetail): Execution => {
  const boots = bootsOf(detail)
  const live = detail.run.endedAt === null

  return {
    id: detail.run.id,
    workflow: detail.run.workflow,
    status: stateOf(detail.run),
    startedAt: detail.run.startedAt,
    endedAt: detail.run.endedAt,
    trigger: detail.run.trigger,
    boot: boots.at(-1)?.id ?? "unknown",
    boots,
    ...(live && Predicate.isString(detail.run.latest) ? { currentDetails: detail.run.latest } : {}),
    input: json(detail.input),
    ...resultOf(detail),
    groups: detail.steps.map((step) => groupOf(detail, step)),
    events: eventsOf(detail)
  }
}
