import { BunRuntime } from "@effect/platform-bun"
import { Array, Clock, Console, DateTime, Effect, Option, Predicate, Schedule, Schema, String } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

const world = "http://localhost:7800"
const tether = "http://localhost:7700"
const tempo = "http://localhost:3300/api/datasources/proxy/uid/tempo/api/traces"

type Check = {
  readonly name: string
  readonly scenario: string
  readonly body: unknown
  readonly delivered: (state: unknown, fired: unknown) => Option.Option<string>
  readonly workflow: string
}

const field = (value: unknown, ...path: ReadonlyArray<string>): unknown =>
  Array.reduce(path, value, (current, key) =>
    Predicate.isObjectOrArray(current) ? Reflect.get(current, key) : undefined
  )

const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

const text = (value: unknown): string => (Predicate.isString(value) ? value : "")

const fromTether = (messages: unknown) =>
  Option.map(
    Array.findLast(list(messages), (message) => field(message, "author") === "tether"),
    (message) => text(field(message, "text"))
  )

const replyTo = (messages: unknown, fired: unknown) =>
  fromTether(list(messages).filter((message) => field(message, "thread") === field(fired, "id")))

const checks: ReadonlyArray<Check> = [
  {
    name: "GitHub pull request is labelled",
    scenario: "github-pr",
    body: { branch: "docs/usage" },
    workflow: "Label",
    delivered: (state, fired) =>
      Option.flatMap(
        Array.findFirst(
          list(field(state, "repos", "0", "pulls")),
          (pull) => field(pull, "number") === field(fired, "number")
        ),
        (pull) =>
          list(field(pull, "labels")).length > 0 && list(field(pull, "comments")).length > 0
            ? Option.some(`labels ${list(field(pull, "labels")).join(", ")}`)
            : Option.none()
      )
  },
  {
    name: "Support PSA in #support (repo + help center)",
    scenario: "slack-mention",
    body: { channel: "C0SUP", author: "e2e-check" },
    workflow: "Thread",
    delivered: (state, fired) => replyTo(field(state, "slack"), fired)
  },
  {
    name: "PM question in #product (repo + help center)",
    scenario: "slack-mention",
    body: { channel: "C0PROD", author: "e2e-check" },
    workflow: "Thread",
    delivered: (state, fired) => replyTo(field(state, "slack"), fired)
  },
  {
    name: "Discord mention gets a reply",
    scenario: "discord-mention",
    body: { author: "e2e-check" },
    workflow: "Thread",
    delivered: (state, fired) => replyTo(field(state, "discord"), fired)
  },
  {
    name: "Jira bug is reproduced, patched and triaged",
    scenario: "jira-issue",
    body: {},
    workflow: "Triage",
    delivered: (state, fired) =>
      Option.flatMap(
        Array.findFirst(list(field(state, "issues")), (issue) => field(issue, "key") === field(fired, "key")),
        (issue) =>
          field(issue, "status") === "Triaged" && list(field(issue, "comments")).length > 0
            ? Option.some(`${text(field(issue, "priority"))}, ${list(field(issue, "labels")).join(", ")}`)
            : Option.none()
      )
  },
  {
    name: "Intercom customer answered from the help center only",
    scenario: "intercom-conversation",
    body: { author: "e2e-check" },
    workflow: "Thread",
    delivered: (state, fired) =>
      Option.flatMap(
        Array.findFirst(
          list(field(state, "conversations")),
          (conversation) => field(conversation, "id") === field(fired, "id")
        ),
        (conversation) =>
          Option.map(
            Array.findLast(list(field(conversation, "parts")), (part) => field(part, "author") === "tether"),
            (part) => text(field(part, "body"))
          )
      )
  }
]

const json = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
  const client = yield* HttpClient.HttpClient
  const response = yield* client.execute(request)

  return yield* HttpClientResponse.schemaBodyJson(Schema.Unknown)(response)
})

const fire = (check: Check) =>
  json(
    HttpClientRequest.post(`${world}/scenarios/${check.scenario}`).pipe(HttpClientRequest.bodyJsonUnsafe(check.body))
  )

const waitFor = (check: Check, fired: unknown) =>
  json(HttpClientRequest.get(`${world}/state`)).pipe(
    Effect.flatMap((state) =>
      Effect.mapError(Effect.fromOption(check.delivered(state, fired)), () => `still waiting for: ${check.name}`)
    ),
    Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 150 })
  )

const runId = (fired: unknown): string => {
  const answer = text(field(fired, "tether"))
  const match = /([0-9a-f]{32})/.exec(answer)

  return match?.[1] ?? ""
}

type Found = { readonly run: string; readonly tools: number; readonly trace: string; readonly id: string }

const startedAt = (row: unknown): number =>
  Option.getOrElse(Option.map(DateTime.make(text(field(row, "started_at"))), DateTime.toEpochMillis), () => 0)

const matches = (check: Check, byId: string, started: number) => (row: unknown) => {
  if (byId !== "") return field(row, "id") === byId

  if (field(row, "workflow") !== check.workflow) return false

  return startedAt(row) >= started - 2000
}

const missingRun: Found = { run: "missing", tools: 0, trace: "missing", id: "" }

const finished = (found: Found) => String.startsWith("done")(found.run) && found.trace === "found"

const isFound = (error: unknown): error is Found => Predicate.isObject(error) && "run" in error

const verifyRun = Effect.fnUntraced(function* (check: Check, fired: unknown, started: number) {
  const listed = yield* json(HttpClientRequest.get(`${tether}/console/api/runs`))
  const runs = list(listed)
  const run = Array.findFirst(runs, matches(check, runId(fired), started))

  if (Option.isNone(run)) return missingRun
  const id = text(field(run.value, "id"))
  const detail = yield* json(HttpClientRequest.get(`${tether}/console/api/runs/${id}`))

  const agent = Array.findFirst(list(field(detail, "steps")), (step) =>
    String.startsWith("agent")(text(field(step, "name")))
  )

  const output = Option.getOrUndefined(
    Option.flatMap(agent, (step) =>
      Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text(field(step, "output")))
    )
  )

  const tools = list(field(output, "transcript")).filter((turn) => field(turn, "role") === "tool call").length
  const traceId = text(field(run.value, "trace_id"))

  const trace =
    traceId === ""
      ? "missing"
      : yield* json(HttpClientRequest.get(`${tempo}/${traceId}`)).pipe(
          Effect.map((found) => (list(field(found, "batches")).length > 0 ? "found" : "empty")),
          Effect.orElseSucceed(() => "not found")
        )

  const status = text(field(run.value, "status"))
  const waiting = String.startsWith("waiting")(text(field(run.value, "latest")))

  const found: Found = {
    run: status === "running" && waiting ? "done (now waiting for a reply)" : status,
    tools,
    trace,
    id
  }

  return found
})

const one = Effect.fnUntraced(function* (check: Check) {
  const started = yield* Clock.currentTimeMillis
  const fired = yield* fire(check)
  const delivered = yield* waitFor(check, fired)
  const ended = yield* Clock.currentTimeMillis

  const verified = yield* verifyRun(check, fired, started).pipe(
    Effect.filterOrFail(finished, (found) => found),
    Effect.retry({ schedule: Schedule.spaced("1 second"), times: 30 }),
    Effect.catchIf(isFound, Effect.succeed)
  )

  const passed = finished(verified) && verified.tools > 0

  return { check, delivered, seconds: (ended - started) / 1000, passed, ...verified }
})

const program = Effect.gen(function* () {
  yield* Console.log("firing every scenario at once, as e2e-check (the world is not reset)…\n")
  const results = yield* Effect.forEach(checks, one, { concurrency: "unbounded" })
  yield* Effect.sleep("8 seconds")

  const rechecked = yield* Effect.forEach(results, (result) =>
    result.trace === "found"
      ? Effect.succeed(result)
      : Effect.map(verifyRun(result.check, { tether: result.id }, 0), (verified) => ({
          ...result,
          ...verified,
          passed: finished(verified) && verified.tools > 0
        }))
  )

  yield* Effect.forEach(rechecked, (result) =>
    Console.log(
      `${result.passed ? "PASS" : "FAIL"}  ${String.padEnd(38)(result.check.name)} ${String.padStart(6)(result.seconds.toFixed(1))}s  run ${result.run}, ${result.tools} tool calls, trace ${result.trace}\n      ${String.substring(0, 160)(String.replaceAll("\n", " ")(result.delivered))}\n      ${tether}/console/runs/${result.id}\n`
    )
  )
  const failed = rechecked.filter((result) => !result.passed).length
  yield* Console.log(failed === 0 ? `all ${rechecked.length} passed` : `${failed} of ${rechecked.length} failed`)

  if (failed > 0) return yield* Effect.fail("end-to-end checks failed")
})

BunRuntime.runMain(program.pipe(Effect.provide(FetchHttpClient.layer)))
