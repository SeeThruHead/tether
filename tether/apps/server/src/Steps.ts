import { Agent, type Answer, type OutOfTokens, type Reading } from "@tether/agent"
import { RunFailed, Step, type Usage } from "@tether/client"
import { Array, Cause, Clock, Duration, Effect, Metric, Option, Predicate, Schedule, Schema, String } from "effect"
import { Activity, DurableClock, WorkflowEngine } from "effect/workflow"
import { attemptStatus, failureOf } from "./Failure.ts"
import { type AttemptEnd, RunsRepo } from "./RunsRepo.ts"
import { Boxes, daemonPath } from "./Boxes.ts"

const Exec = Schema.Struct({ exitCode: Schema.Finite, stdout: Schema.String, stderr: Schema.String })

const stepDuration = Metric.histogram("tether_step_duration_ms", {
  description: "How long each workflow step took",
  boundaries: Metric.exponentialBoundaries({ start: 25, factor: 2, count: 14 })
})

const agentCost = Metric.counter("tether_agent_cost_usd", { description: "Model spend by agent steps" })

const agentTokens = Metric.counter("tether_agent_tokens", { description: "Tokens used by agent steps" })

const outOfTokensWaits = Metric.counter("tether_out_of_tokens_waits", {
  description: "Times an agent step ran out of model tokens and waited for the limit to reset"
})

type StepStatus = "running" | "done" | "accepted" | "failed"

type Finished = "done" | "accepted"

type Retry = { readonly times: number; readonly base: Duration.Input }

type StepOptions<A> = {
  readonly outcome?: (value: A) => Finished
  readonly input?: unknown
  readonly retry?: Retry
}

export const forgeReads: Retry = { times: 3, base: "1 second" }

export const retryable = (error: unknown): boolean =>
  Predicate.hasProperty(error, "retryable") && error.retryable === true

const retrying =
  (retry: Retry | undefined) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    retry === undefined
      ? effect
      : Effect.retry(effect, { schedule: Schedule.exponential(retry.base), times: retry.times, while: retryable })

const recordStep = (step: {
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

const startAttempt = (step: string, input: unknown, startedAt: number) =>
  Effect.gen(function* () {
    const repo = yield* RunsRepo
    const instance = yield* WorkflowEngine.WorkflowInstance
    return yield* Effect.asSome(repo.attemptStart({ runId: instance.executionId, step, input, startedAt }))
  }).pipe(Effect.catch((error) => Effect.as(Effect.logWarning(error.message), Option.none<number>())))

const endAttempt = (step: string, attempt: Option.Option<number>, end: Omit<AttemptEnd, "runId" | "step" | "n">) =>
  Option.match(attempt, {
    onNone: () => Effect.void,
    onSome: (n) =>
      Effect.gen(function* () {
        const repo = yield* RunsRepo
        const instance = yield* WorkflowEngine.WorkflowInstance
        yield* repo.attemptEnd({ ...end, runId: instance.executionId, step, n })
      }).pipe(Effect.catch((error) => Effect.logWarning(error.message)))
  })

const triggerOf = (requestId: string): string => {
  const [prefix] = String.split(":")(requestId)
  if (String.startsWith("cli-")(requestId)) return "cli"
  if (prefix === requestId) return String.includes("#")(requestId) ? "gitea watch" : "cli"

  return prefix
}

export const recorded = (workflow: string) =>
  Effect.fnUntraced(function* <A, E extends { readonly message: string }, R>(
    effect: Effect.Effect<A, E, R>,
    input: { readonly requestId: string },
    executionId: string
  ) {
    const repo = yield* RunsRepo
    const span = yield* Effect.orDie(Effect.currentSpan)
    const log = <B>(record: (found: RunsRepo["Service"]) => Effect.Effect<B, { readonly message: string }>) =>
      record(repo).pipe(
        Effect.asSome,
        Effect.catch((error) => Effect.as(Effect.logWarning(error.message), Option.none()))
      )
    const started = yield* log((found) =>
      found.start({
        id: executionId,
        workflow,
        trigger: triggerOf(input.requestId),
        input,
        traceId: span.traceId
      })
    )
    const fresh = Option.getOrElse(started, () => "same" as const)
    if (fresh === "new")
      yield* log((found) => found.event(executionId, "started", `triggered by ${triggerOf(input.requestId)}`))
    if (fresh === "resumed") {
      yield* Effect.logWarning(`resumed ${workflow} run ${executionId} after the server restarted`)
      yield* log((found) =>
        found.event(
          executionId,
          "resumed",
          `a new server process (boot ${String.substring(0, 8)(found.boot)}) picked the run up from its journal`
        )
      )
    }

    return yield* effect.pipe(
      Effect.tap((output) =>
        log((found) =>
          Effect.andThen(
            found.finish(executionId, { status: "done", output, error: null }),
            found.event(executionId, "finished", "done")
          )
        )
      ),
      Effect.tapError((error) =>
        log((found) =>
          Effect.andThen(
            found.finish(executionId, { status: "failed", output: null, error: error.message }),
            found.event(executionId, "failed", error.message)
          )
        )
      )
    )
  })

export const note = Effect.fnUntraced(function* (kind: string, detail: string, once = false) {
  const repo = yield* RunsRepo
  const id = (yield* WorkflowEngine.WorkflowInstance).executionId
  const written = once ? repo.eventOnce(id, kind, detail) : repo.event(id, kind, detail)
  yield* written.pipe(Effect.catch((error) => Effect.logWarning(error.message)))
})

const succeeded = (): Finished => "done"

const recordFailure = Effect.fnUntraced(function* (
  name: string,
  started: number,
  attempt: Option.Option<number>,
  cause: Cause.Cause<unknown>
) {
  const ended = yield* Clock.currentTimeMillis
  const failure = failureOf(cause)
  yield* recordStep({
    name,
    status: "failed",
    ms: ended - started,
    detail: failure.message,
    output: null,
    startedAt: started
  })
  yield* endAttempt(name, attempt, {
    status: attemptStatus(failure),
    endedAt: ended,
    output: null,
    failure
  })
})

const timed = <S extends Schema.Top, R>(
  name: string,
  effect: Effect.Effect<S["Type"], { readonly message: string }, R>,
  detail: (value: S["Type"]) => string,
  options: StepOptions<S["Type"]>
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis
    yield* recordStep({ name, status: "running", ms: 0, detail: "running", output: null, startedAt: started })
    const attempt = yield* startAttempt(name, options.input, started)
    const value = yield* Effect.tapCause(effect, (cause) => recordFailure(name, started, attempt, cause))
    const ended = yield* Clock.currentTimeMillis
    const outcome = (options.outcome ?? succeeded)(value)
    yield* stepDuration.pipe(Metric.withAttributes({ step: name }), Metric.update(ended - started))
    yield* recordStep({
      name,
      status: outcome,
      ms: ended - started,
      detail: detail(value),
      output: value,
      startedAt: started
    })
    yield* endAttempt(name, attempt, { status: outcome, endedAt: ended, output: value, failure: null })

    return { value, step: { name, ms: ended - started, detail: detail(value) } }
  }).pipe(Effect.withSpan(`step ${name}`))

export const step = <S extends Schema.Top, R>(
  name: string,
  success: S,
  effect: Effect.Effect<S["Type"], { readonly message: string }, R>,
  detail: (value: S["Type"]) => string,
  options: StepOptions<S["Type"]> = {}
) =>
  Activity.make({
    name,
    success: Schema.Struct({ value: success, step: Step }),
    error: RunFailed,
    execute: timed<S, R>(name, effect, detail, options).pipe(
      retrying(options.retry),
      Effect.mapError((error) => new RunFailed({ step: name, detail: error.message }))
    )
  })

const lastLine = (text: string): string => Array.lastNonEmpty(String.split("\n")(String.trim(text)))

export const openBox = (box: string, label = "") =>
  step(
    `open box${label}`,
    Schema.Struct({ image: Schema.String, reused: Schema.Boolean }),
    Effect.gen(function* () {
      const sandbox = yield* (yield* Boxes).open(box)

      return { image: sandbox.image, reused: sandbox.reused.box }
    }),
    (opened) => `${box} ${opened.reused ? "taken warm from the pool" : `started from ${opened.image}`}`,
    { input: { box } }
  )

export const run = (box: string, title: string, command: string, mayFail = false) =>
  step(
    title,
    Exec,
    Effect.gen(function* () {
      const sandbox = yield* (yield* Boxes).open(box)
      const result = yield* sandbox.exec(`set -o pipefail; ${command}`)
      if (mayFail || result.exitCode === 0) return result

      return yield* Effect.fail({ message: `exit ${result.exitCode}: ${String.trim(result.stderr)}`, ...result })
    }),
    (result) => `exit ${result.exitCode}: ${lastLine(result.stdout)}`,
    { outcome: (result) => (result.exitCode === 0 ? "done" : "accepted"), input: { box, command, mayFail } }
  )

export const sealBox = (box: string, label: string) =>
  step(
    `seal box${label}`,
    Schema.Void,
    Effect.gen(function* () {
      yield* (yield* (yield* Boxes).open(box)).seal
    }),
    () => `${box} is off every network; the agent works offline`
  )

export const unsealBox = (box: string, label: string) =>
  step(
    `unseal box${label}`,
    Schema.Void,
    Effect.gen(function* () {
      yield* (yield* (yield* Boxes).open(box)).unseal
    }),
    () => `${box} is back on the box network, reaching out only through the ward`
  )

export const closeBox = (box: string, label = "") =>
  step(
    `close box${label}`,
    Schema.Void,
    Effect.gen(function* () {
      yield* (yield* Boxes).close(box)
    }),
    () => `removed ${box}`
  )

const AnswerSchema = Schema.Struct({
  text: Schema.String,
  transcript: Schema.Array(
    Schema.Struct({
      role: Schema.Literals(["user", "assistant", "tool call", "tool result", "model turn"]),
      text: Schema.String,
      tool: Schema.String,
      failed: Schema.Boolean,
      at: Schema.Finite,
      ms: Schema.Finite
    })
  ),
  decision: Schema.Unknown,
  tools: Schema.Array(Schema.Struct({ name: Schema.String, arguments: Schema.String, failed: Schema.Boolean })),
  turns: Schema.Finite,
  tokens: Schema.Struct({ input: Schema.Finite, output: Schema.Finite, cached: Schema.Finite }),
  cost: Schema.Finite
})

export type Access =
  | { readonly _tag: "box"; readonly box: string; readonly helpCenter?: string }
  | { readonly _tag: "knowledge"; readonly baseUrl: string }

const nameOf = (input: { readonly name?: string }) => input.name ?? "agent"

type Think = {
  readonly key: string
  readonly name?: string
  readonly conversation?: string
  readonly access: Access
  readonly model: string
  readonly instructions: string
  readonly prompt: string
  readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
  readonly reading?: Reading
}

const Attempt = Schema.Union([
  Schema.TaggedStruct("answered", { answer: AnswerSchema }),
  Schema.TaggedStruct("outOfTokens", { detail: Schema.String, retryInMs: Schema.Finite })
])

const resumePrompt = [
  "You were paused because the model ran out of tokens, and the limit has now reset.",
  "Everything you did so far is above in this conversation and still in the box.",
  "Carry on with the same task from where you stopped; do not start over."
].join(" ")

const attemptName = (input: Think, wait: number) => (wait === 0 ? nameOf(input) : `${nameOf(input)} after wait ${wait}`)

const attempt = (input: Think, wait: number) =>
  step(
    attemptName(input, wait),
    Attempt,
    Effect.gen(function* () {
      const agent = yield* Agent
      const access = input.access
      const where =
        access._tag === "box"
          ? {
              box: {
                id: `box:${access.box}`,
                cwd: "/work",
                command: yield* (yield* (yield* Boxes).open(access.box)).attach([daemonPath])
              },
              ...(access.helpCenter === undefined ? {} : { knowledge: { baseUrl: access.helpCenter } })
            }
          : { knowledge: { baseUrl: access.baseUrl } }
      if (wait === 0)
        yield* note(
          "agent",
          access._tag === "box"
            ? `${nameOf(input)} works in box ${access.box} with read, write, edit and bash${access.helpCenter === undefined ? "" : ", plus the help center"}`
            : `${nameOf(input)} has no box and no repository: help center tools only`
        )

      const answer = yield* agent.ask({
        key: wait === 0 ? input.key : `${input.key}/after-wait-${wait}`,
        conversation: input.conversation ?? input.key,
        ...where,
        model: input.model,
        instructions: input.instructions,
        prompt: wait === 0 ? input.prompt : resumePrompt,
        ...(input.decision ? { decision: input.decision } : {}),
        ...(input.reading === undefined ? {} : { reading: input.reading })
      })
      yield* agentCost.pipe(Metric.withAttributes({ model: input.model }), Metric.update(answer.cost))
      yield* agentTokens.pipe(
        Metric.withAttributes({ model: input.model, kind: "input" }),
        Metric.update(answer.tokens.input)
      )
      yield* agentTokens.pipe(
        Metric.withAttributes({ model: input.model, kind: "output" }),
        Metric.update(answer.tokens.output)
      )

      return { _tag: "answered" as const, answer }
    }).pipe(
      Effect.catchTag("OutOfTokens", (limit: OutOfTokens) =>
        Effect.succeed({ _tag: "outOfTokens" as const, detail: limit.detail, retryInMs: limit.retryInMs })
      )
    ),
    (result) =>
      result._tag === "answered"
        ? `${result.answer.turns} turns, ${result.answer.tools.length} tool calls, $${result.answer.cost.toFixed(4)}`
        : `out of tokens, waiting ${Duration.format(Duration.millis(result.retryInMs))}`,
    {
      input: {
        model: input.model,
        access: input.access,
        conversation: input.conversation ?? input.key,
        wait,
        prompt: wait === 0 ? input.prompt : resumePrompt
      }
    }
  )

export const mostWaits = 40

const slackFor = (retryInMs: number) => Duration.millis(Math.min(60_000, retryInMs / 10))

const waitOut = Effect.fnUntraced(function* (input: Think, wait: number, retryInMs: number, detail: string) {
  const duration = Duration.sum(Duration.millis(retryInMs), slackFor(retryInMs))
  yield* outOfTokensWaits.pipe(Metric.withAttributes({ model: input.model }), Metric.update(1))
  yield* note("out of tokens", `${nameOf(input)} wait ${wait}: ${detail}`, true)
  yield* note("waiting", `${nameOf(input)} wait ${wait}: out of tokens, resuming in ${Duration.format(duration)}`, true)
  yield* DurableClock.sleep({ name: `${nameOf(input)} wait ${wait}`, duration, inMemoryThreshold: 0 })
  yield* note("woke", `${nameOf(input)} wait ${wait}: the limit reset, carrying on`, true)
})

export const think = (
  input: Think
): Effect.Effect<
  { readonly value: Answer; readonly step: Step },
  RunFailed,
  Agent | Boxes | RunsRepo | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance
> => {
  const from = (
    wait: number
  ): Effect.Effect<
    { readonly value: Answer; readonly step: Step },
    RunFailed,
    Agent | Boxes | RunsRepo | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance
  > =>
    Effect.flatMap(attempt(input, wait), (result) => {
      const value = result.value
      if (value._tag === "answered") return Effect.succeed({ value: value.answer, step: result.step })
      if (wait >= mostWaits)
        return Effect.fail(
          new RunFailed({ step: attemptName(input, wait), detail: `still out of tokens after ${wait} waits` })
        )
      return Effect.andThen(waitOut(input, wait + 1, value.retryInMs, value.detail), from(wait + 1))
    })
  return from(0)
}

export const usageOf = (model: string, answer: Answer): Usage => ({
  model,
  turns: answer.turns,
  toolCalls: answer.tools.length,
  inputTokens: answer.tokens.input,
  outputTokens: answer.tokens.output,
  cachedTokens: answer.tokens.cached,
  costUsd: answer.cost
})

export const boxFor = (executionId: string): string =>
  `tether-${String.toLowerCase(String.substring(0, 12)(executionId))}`

export const closeOnFailure = <A, E, R>(effect: Effect.Effect<A, E, R>, _input: unknown, executionId: string) =>
  Effect.onError(effect, (cause) =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.ignore(closeBox(boxFor(executionId)))
  )
