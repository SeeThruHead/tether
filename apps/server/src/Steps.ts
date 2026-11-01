import { Agent, type Answer } from "@tether/agent"
import { RunFailed, Step, type Usage } from "@tether/api"
import { Array, Cause, Clock, Effect, Metric, Option, Schema, String } from "effect"
import { Activity, WorkflowEngine } from "effect/workflow"
import { RunsRepo } from "./RunsRepo.ts"
import { Boxes } from "./Boxes.ts"

const Exec = Schema.Struct({ exitCode: Schema.Finite, stdout: Schema.String, stderr: Schema.String })

const stepDuration = Metric.histogram("tether_step_duration_ms", {
  description: "How long each workflow step took",
  boundaries: Metric.exponentialBoundaries({ start: 25, factor: 2, count: 14 })
})

const agentCost = Metric.counter("tether_agent_cost_usd", { description: "Model spend by agent steps" })

const agentTokens = Metric.counter("tether_agent_tokens", { description: "Tokens used by agent steps" })

const recordStep = (step: {
  readonly name: string
  readonly status: "running" | "done" | "failed"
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

const timed = <S extends Schema.Top, R>(
  name: string,
  effect: Effect.Effect<S["Type"], { readonly message: string }, R>,
  detail: (value: S["Type"]) => string
) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis
    yield* recordStep({ name, status: "running", ms: 0, detail: "running", output: null, startedAt: started })
    const value = yield* Effect.mapError(effect, (error) => new RunFailed({ step: name, detail: error.message })).pipe(
      Effect.tapError((error) =>
        Effect.flatMap(Clock.currentTimeMillis, (ended) =>
          recordStep({
            name,
            status: "failed",
            ms: ended - started,
            detail: error.detail,
            output: null,
            startedAt: started
          })
        )
      )
    )
    const ended = yield* Clock.currentTimeMillis
    yield* stepDuration.pipe(Metric.withAttributes({ step: name }), Metric.update(ended - started))
    yield* recordStep({
      name,
      status: "done",
      ms: ended - started,
      detail: detail(value),
      output: value,
      startedAt: started
    })

    return { value, step: { name, ms: ended - started, detail: detail(value) } }
  }).pipe(Effect.withSpan(`step ${name}`))

export const step = <S extends Schema.Top, R>(
  name: string,
  success: S,
  effect: Effect.Effect<S["Type"], { readonly message: string }, R>,
  detail: (value: S["Type"]) => string
) =>
  Activity.make({
    name,
    success: Schema.Struct({ value: success, step: Step }),
    error: RunFailed,
    execute: timed<S, R>(name, effect, detail)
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
    (opened) => `${box} ${opened.reused ? "taken warm from the pool" : `started from ${opened.image}`}`
  )

export const run = (box: string, title: string, command: string, mayFail = false) =>
  step(
    title,
    Exec,
    Effect.gen(function* () {
      const sandbox = yield* (yield* Boxes).open(box)
      const result = yield* sandbox.exec(command)
      if (mayFail || result.exitCode === 0) return result

      return yield* Effect.fail({ message: `exit ${result.exitCode}: ${String.trim(result.stderr)}` })
    }),
    (result) => `exit ${result.exitCode}: ${lastLine(result.stdout)}`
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

export const think = (input: {
  readonly key: string
  readonly name?: string
  readonly conversation?: string
  readonly access: Access
  readonly model: string
  readonly instructions: string
  readonly prompt: string
  readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
}) =>
  step(
    nameOf(input),
    AnswerSchema,
    Effect.gen(function* () {
      const agent = yield* Agent
      const access = input.access
      const where =
        access._tag === "box"
          ? {
              box: {
                id: `box:${access.box}`,
                cwd: "/work",
                command: (yield* (yield* Boxes).open(access.box)).attach(["/usr/local/bin/pi-env"])
              },
              ...(access.helpCenter === undefined ? {} : { knowledge: { baseUrl: access.helpCenter } })
            }
          : { knowledge: { baseUrl: access.baseUrl } }
      yield* note(
        "agent",
        access._tag === "box"
          ? `${nameOf(input)} works in box ${access.box} with read, write, edit and bash${access.helpCenter === undefined ? "" : ", plus the help center"}`
          : `${nameOf(input)} has no box and no repository: help center tools only`
      )

      const answer = yield* agent.ask({
        key: input.key,
        ...(input.conversation === undefined ? {} : { conversation: input.conversation }),
        ...where,
        model: input.model,
        instructions: input.instructions,
        prompt: input.prompt,
        ...(input.decision ? { decision: input.decision } : {})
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

      return answer
    }),
    (answer) => `${answer.turns} turns, ${answer.tools.length} tool calls, $${answer.cost.toFixed(4)}`
  )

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
