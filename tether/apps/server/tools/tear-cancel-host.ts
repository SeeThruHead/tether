import { host } from "@anomaly/tear/mbt"
import { Effect, Exit, Random, Ref, Schedule, Schema, Scope, String } from "effect"
import { cancelRun } from "../src/Cancel.ts"
import { tether } from "../src/testing.fixtures.ts"

type Harness = Effect.Success<typeof tether>

type RunIds = Ref.Ref<ReadonlyArray<string>>

type App = {
  readonly harness: Harness
  readonly scope: Scope.Closeable
  readonly started: RunIds
  readonly accepted: RunIds
  readonly refusedAsUnknown: RunIds
}

export type Act =
  | { readonly op: "mention" }
  | { readonly op: "cancel"; readonly run: number }
  | { readonly op: "cancelOnLastWake"; readonly run: number }
  | { readonly op: "wait"; readonly ms: number }

export type RunView = {
  readonly run: number
  readonly status: string
  readonly events: ReadonlyArray<string>
  readonly cancelAccepted: boolean
}

export type Snap = { readonly runs: ReadonlyArray<RunView>; readonly refusedAsUnknown: number }

const RunDetail = Schema.Struct({
  run: Schema.Struct({ status: Schema.String }),
  events: Schema.Array(Schema.Struct({ kind: Schema.String }))
})

const notRecordedYet = { status: "missing", events: [] }

const Mentioned = Schema.Struct({ tether: Schema.String })

const runIdIn = (answer: string): string => /([0-9a-f]{32})/.exec(answer)?.[1] ?? ""

const remember = (list: RunIds, id: string) => Ref.update(list, (all) => [...all, id])

const mention = Effect.fnUntraced(function* (app: App) {
  const asked = yield* app.harness.world("POST", "/scenarios/slack-mention", {
    channel: "C0ENG",
    text: "<@U0TETHER> why is February wrong?"
  })

  const answer = yield* Schema.decodeUnknownEffect(Mentioned)(asked.json).pipe(Effect.orDie)
  yield* remember(app.started, runIdIn(answer.tether))
})

const runDetail = Effect.fnUntraced(function* (app: App, id: string) {
  const response = yield* app.harness.tether("GET", `/console/api/runs/${id}`)

  const detail = yield* Schema.decodeUnknownEffect(RunDetail)(response.json).pipe(
    Effect.map(({ run, events }) => ({ status: run.status, events: events.map((event) => event.kind) })),
    Effect.orElseSucceed(() => notRecordedYet)
  )

  return detail
})

const isUnknownRun = (message: string) => String.includes("there is no run")(message)

const cancel = (app: App, runId: string) =>
  cancelRun({ runId, reason: "nobody needs it" }).pipe(
    Effect.provide(app.harness.context),
    Effect.andThen(remember(app.accepted, runId)),
    Effect.catch((refusal) => (isUnknownRun(refusal.message) ? remember(app.refusedAsUnknown, runId) : Effect.void))
  )

const wokeTwice = (events: ReadonlyArray<string>) => events.filter((kind) => kind === "woke").length >= 2

const lastWake = (app: App, runId: string) =>
  runDetail(app, runId).pipe(
    Effect.filterOrFail(
      ({ events }) => wokeTwice(events),
      () => "not yet"
    ),
    Effect.retry({ schedule: Schedule.spaced("5 millis"), times: 1000 }),
    Effect.ignore
  )

const nthRun = (app: App, run: number) => Effect.map(Ref.get(app.started), (started) => started[run])

const cancelNth = (app: App, { run, when }: { readonly run: number; readonly when: "now" | "onLastWake" }) =>
  Effect.flatMap(nthRun(app, run), (runId) => {
    if (runId === undefined) return Effect.void

    if (when === "now") return cancel(app, runId)

    return lastWake(app, runId).pipe(Effect.andThen(cancel(app, runId)))
  })

const perform = (app: App, action: Act) => {
  if (action.op === "mention") return mention(app)

  if (action.op === "wait") return Effect.sleep(action.ms)

  if (action.op === "cancel") return cancelNth(app, { run: action.run, when: "now" })

  return cancelNth(app, { run: action.run, when: "onLastWake" })
}

const view = (app: App, accepted: ReadonlyArray<string>) => (id: string, run: number) =>
  Effect.map(runDetail(app, id), ({ status, events }): RunView => ({
    run,
    status,
    events,
    cancelAccepted: accepted.includes(id)
  }))

const snapshot = Effect.fnUntraced(function* (app: App) {
  const accepted = yield* Ref.get(app.accepted)
  const started = yield* Ref.get(app.started)
  const refused = yield* Ref.get(app.refusedAsUnknown)
  const runs = yield* Effect.forEach(started, view(app, accepted))
  const snap: Snap = { runs, refusedAsUnknown: refused.length }

  return snap
})

const freshRunIds = (seed: bigint) => Random.withSeed(`${seed}:${performance.timeOrigin + performance.now()}`)

const openHarness = Effect.fnUntraced(function* (seed: bigint) {
  const scope = yield* Scope.make()
  const harness = yield* tether.pipe(Scope.provide(scope), freshRunIds(seed))

  const app: App = {
    harness,
    scope,
    started: yield* Ref.make<ReadonlyArray<string>>([]),
    accepted: yield* Ref.make<ReadonlyArray<string>>([]),
    refusedAsUnknown: yield* Ref.make<ReadonlyArray<string>>([])
  }

  return app
})

export const tetherHost = host<App, Act, null, Snap>({
  open: (ctx) => Effect.runPromise(openHarness(ctx.seed)),
  act: (app, action) => Effect.runPromise(Effect.as(perform(app, action), null)),
  observe: (app) => Effect.runPromise(snapshot(app)),
  close: (app) => Effect.runPromise(Effect.sleep("2 seconds").pipe(Effect.andThen(Scope.close(app.scope, Exit.void))))
})

export const ended = (run: RunView) => run.status !== "running" && run.status !== "missing"

const isEnding = (kind: string) => kind === "finished" || kind === "failed" || kind === "cancelled"

export const lastEnding = (run: RunView) => run.events.filter(isEnding).at(-1)

export const endingFor = (status: string) => (status === "done" ? "finished" : status)
