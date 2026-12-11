import {
  type CancelInput,
  type Cancelled,
  type AskInput,
  type ChangeInput,
  type AskResult,
  type InspectInput,
  type InspectResult,
  type LabelInput,
  type LabelResult,
  type ReviewInput,
  type RunFailed,
  Runs,
  type Step,
  type Usage
} from "@tether/client"
import { Array, Clock, Console, Context, Effect, Layer, Option, String } from "effect"
import { Command, Flag } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { Otlp } from "effect/observability"
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc"

type Call<I, A> = (input: I) => Effect.Effect<A, RunFailed | RpcClientError.RpcClientError>

export class RunsClient extends Context.Service<
  RunsClient,
  {
    readonly inspect: Call<typeof InspectInput.Type, typeof InspectResult.Type>
    readonly ask: Call<typeof AskInput.Type, typeof AskResult.Type>
    readonly label: Call<typeof LabelInput.Type, typeof LabelResult.Type>
    readonly change: Call<typeof ChangeInput.Type, { readonly runId: string }>
    readonly review: Call<typeof ReviewInput.Type, { readonly runId: string }>
    readonly cancel: Call<typeof CancelInput.Type, typeof Cancelled.Type>
  }
>()("tether/cli/RunsClient") {
  static readonly layer = (url: string) =>
    Layer.effect(
      RunsClient,
      Effect.map(RpcClient.make(Runs), (client) =>
        RunsClient.of({
          inspect: (input) => client.inspect(input),
          ask: (input) => client.ask(input),
          label: (input) => client.label(input),
          change: (input) => client.change(input),
          review: (input) => client.review(input),
          cancel: (input) => client.cancel(input)
        })
      )
    ).pipe(
      Layer.provide(RpcClient.layerProtocolHttp({ url })),
      Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer])
    )
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)}s`

const stepLine = (step: Step): string =>
  `  ${String.padEnd(28)(step.name)} ${String.padStart(8)(seconds(step.ms))}  ${step.detail}`

const usageLine = (usage: Usage): string =>
  `  model ${usage.model}: ${usage.turns} turns, ${usage.toolCalls} tool calls, ${usage.inputTokens} in / ${usage.outputTokens} out tokens (${usage.cachedTokens} cached), $${usage.costUsd.toFixed(4)}`

const printSteps = (steps: ReadonlyArray<Step>, wall: number) =>
  Console.log(
    Array.join(
      [
        "",
        "steps",
        ...Array.map(steps, stepLine),
        `  ${String.padEnd(28)("total (wall clock)")} ${String.padStart(8)(seconds(wall))}`
      ],
      "\n"
    )
  )

const requestId = Flag.String("request-id").pipe(
  Flag.withDescription("Request id; the same id returns the same run instead of starting another"),
  Flag.optional
)

const model = Flag.String("model").pipe(Flag.withDescription("Model for agent steps"), Flag.withDefault("gpt-6-sol"))

const freshId = Effect.map(Clock.currentTimeMillis, (now) => `cli-${now}`)

const timed = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const started = yield* Clock.currentTimeMillis
  const value = yield* effect
  const ended = yield* Clock.currentTimeMillis

  return { value, wall: ended - started }
})

const idOf = (given: Option.Option<string>) => Option.match(given, { onNone: () => freshId, onSome: Effect.succeed })

const inspect = Command.make(
  "inspect",
  {
    repo: Flag.String("repo").pipe(Flag.withDescription("Git URL to clone into a fresh box")),
    request: requestId
  },
  Effect.fn("Cli.inspect")(function* (input) {
    const client = yield* RunsClient
    const run = yield* timed(client.inspect({ requestId: yield* idOf(input.request), repo: input.repo }))
    yield* Console.log(
      `${run.value.lastCommit}\n${run.value.files} files, ${run.value.lines} lines, tests ${run.value.testsPassed ? "passed" : "failed"}\n\n${run.value.testOutput}`
    )
    yield* printSteps(run.value.steps, run.wall)
  })
).pipe(Command.withDescription("Clone a repo into a box, count it and run its tests; no model involved"))

const ask = Command.make(
  "ask",
  {
    prompt: Flag.String("prompt").pipe(Flag.withDescription("What to ask the agent")),
    repo: Flag.String("repo").pipe(Flag.withDescription("Git URL to check out first"), Flag.optional),
    model,
    request: requestId
  },
  Effect.fn("Cli.ask")(function* (input) {
    const client = yield* RunsClient

    const run = yield* timed(
      client.ask({
        requestId: yield* idOf(input.request),
        prompt: input.prompt,
        model: input.model,
        ...Option.match(input.repo, { onNone: () => ({}), onSome: (repo) => ({ repo }) })
      })
    )

    yield* Console.log(run.value.answer)
    yield* printSteps(run.value.steps, run.wall)
    yield* Console.log(usageLine(run.value.usage))
  })
).pipe(Command.withDescription("Ask an agent working in a fresh box"))

const label = Command.make(
  "label",
  {
    owner: Flag.String("owner").pipe(Flag.withDefault("sth")),
    repo: Flag.String("repo").pipe(Flag.withDefault("tether-playground")),
    number: Flag.Int("pr").pipe(Flag.withDescription("Pull request number")),
    model,
    request: requestId
  },
  Effect.fn("Cli.label")(function* (input) {
    const client = yield* RunsClient

    const run = yield* timed(
      client.label({
        requestId: yield* idOf(input.request),
        owner: input.owner,
        repo: input.repo,
        number: input.number,
        model: input.model
      })
    )

    yield* Console.log(`labels: ${Array.join(run.value.labels, ", ")}\n${run.value.reason}`)
    yield* printSteps(run.value.steps, run.wall)
    yield* Console.log(usageLine(run.value.usage))
  })
).pipe(Command.withDescription("Label a Gitea pull request: an agent reads it in a box, tether applies the labels"))

const telemetry = Otlp.layerJson({
  baseUrl: "http://localhost:4318",
  resource: { serviceName: "tether-cli", serviceVersion: "0.0.0" }
}).pipe(Layer.provide(FetchHttpClient.layer))

const change = Command.make(
  "change",
  {
    repo: Flag.String("repo").pipe(Flag.withDescription("owner/name on Gitea"), Flag.withDefault("sth/acme-billing")),
    request: Flag.String("request").pipe(
      Flag.withDescription("What to change; tether opens a PR and works through review")
    ),
    checkIn: Flag.Int("check-in").pipe(
      Flag.withDescription("Seconds before a review reminder"),
      Flag.withDefault(86400)
    ),
    model,
    requestId
  },
  Effect.fn("Cli.change")(function* (input) {
    const client = yield* RunsClient
    const [owner, repo = ""] = String.split("/")(input.repo)

    const started = yield* client.change({
      requestId: yield* idOf(input.requestId),
      owner,
      repo,
      request: input.request,
      model: input.model,
      checkInSeconds: input.checkIn
    })

    yield* Console.log(`started ${started.runId}\nhttp://localhost:7700/console/runs/${started.runId}`)
  })
).pipe(
  Command.withDescription(
    "Ask tether for a change: it opens a PR on Gitea and keeps working through your review comments"
  )
)

const review = Command.make(
  "review",
  {
    repo: Flag.String("repo").pipe(Flag.withDescription("owner/name on Gitea"), Flag.withDefault("sth/sth-life")),
    model: Flag.String("model").pipe(Flag.withDescription("Model for the review"), Flag.withDefault("gpt-6-astra")),
    checkIn: Flag.Int("check-in").pipe(
      Flag.withDescription("Seconds before a review reminder on the pull request"),
      Flag.withDefault(86400)
    ),
    requestId
  },
  Effect.fn("Cli.review")(function* (input) {
    const client = yield* RunsClient
    const [owner, repo = ""] = String.split("/")(input.repo)

    const started = yield* client.review({
      requestId: yield* idOf(input.requestId),
      owner,
      repo,
      model: input.model,
      checkInSeconds: input.checkIn
    })

    yield* Console.log(`started ${started.runId}\nhttp://localhost:7700/console/runs/${started.runId}`)
  })
).pipe(
  Command.withDescription(
    "Start an architecture review now: tether checks the repo, an agent reviews it, and a PR carries the findings"
  )
)

const cancel = Command.make(
  "cancel",
  {
    run: Flag.String("run").pipe(Flag.withDescription("The run's id, as the console shows it")),
    reason: Flag.String("reason").pipe(Flag.withDescription("Why, recorded on the run"))
  },
  Effect.fn("Cli.cancel")(function* (input) {
    const client = yield* RunsClient
    const cancelled = yield* client.cancel({ runId: input.run, reason: input.reason })
    yield* Console.log(`cancelled ${cancelled.workflow} run ${cancelled.runId}`)
  })
).pipe(Command.withDescription("Cancel a run that is still going; its box is removed and it ends as cancelled"))

export const runCommandWith = <E, R>(client: Layer.Layer<RunsClient, E, R>) =>
  Command.make("run").pipe(
    Command.withDescription("Start a workflow on the tether server and wait for it"),
    Command.withSubcommands([inspect, ask, label, change, review, cancel]),
    Command.provide(client)
  )

export const runCommand = (url: string) => runCommandWith(Layer.merge(RunsClient.layer(url), telemetry))
