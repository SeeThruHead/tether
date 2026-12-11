import { Context, Effect, Layer, Option, Schema, String } from "effect"
import { SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"

const encodeJson = (value: unknown) =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value).pipe(Effect.orDie)

export class RunsRepoError extends Schema.TaggedError<RunsRepoError, { readonly brand: unique symbol }>()(
  "RunsRepoError",
  { action: Schema.String, detail: Schema.String }
) {
  override get message() {
    return `could not ${this.action} in the run log: ${this.detail}`
  }
}

export const RunRow = Schema.Struct({
  id: Schema.String,
  workflow: Schema.String,
  trigger: Schema.String,
  status: Schema.String,
  input: Schema.String,
  output: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  trace_id: Schema.NullOr(Schema.String),
  started_at: Schema.Date,
  ended_at: Schema.NullOr(Schema.Date),
  steps: Schema.Finite,
  cost: Schema.NullOr(Schema.Finite),
  resumes: Schema.Finite,
  latest: Schema.NullOr(Schema.String)
})

export type RunRow = typeof RunRow.Type

export const FailedRun = Schema.Struct({ ...RunRow.fields, failed_step: Schema.NullOr(Schema.String) })

export type FailedRun = typeof FailedRun.Type

export const AnnouncedTo = Schema.String.pipe(Schema.brand("AnnouncedTo"))

export type AnnouncedTo = typeof AnnouncedTo.Type

export const StepRow = Schema.Struct({
  name: Schema.String,
  ms: Schema.Finite,
  detail: Schema.String,
  output: Schema.NullOr(Schema.String),
  trace_id: Schema.NullOr(Schema.String),
  span_id: Schema.NullOr(Schema.String),
  started_at: Schema.Date,
  attempts: Schema.Finite,
  status: Schema.String
})

export type StepRow = typeof StepRow.Type

export const EventRow = Schema.Struct({
  at: Schema.Date,
  kind: Schema.String,
  detail: Schema.String
})

export type EventRow = typeof EventRow.Type

export const AttemptRow = Schema.Struct({
  step: Schema.String,
  n: Schema.Finite,
  reason: Schema.String,
  input: Schema.NullOr(Schema.String),
  started_at: Schema.Date,
  ended_at: Schema.NullOr(Schema.Date),
  boot: Schema.String,
  status: Schema.String,
  output: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.String)
})

export type AttemptRow = typeof AttemptRow.Type

export type AttemptEnd = {
  readonly runId: string
  readonly step: string
  readonly n: number
  readonly status: "done" | "accepted" | "failed" | "interrupted"
  readonly endedAt: number
  readonly output: unknown
  readonly failure: unknown
}

const reasonAfter = (previous: string | undefined): string => {
  if (previous === undefined) return "first"

  if (previous === "interrupted") return "restart"

  return "retry"
}

const failure = (action: string) => (error: { readonly message: string }) =>
  new RunsRepoError({ action, detail: error.message })

const runColumns = `r.id, r.workflow, r.trigger, r.status, r.input::text as input, r.output::text as output, r.error, r.trace_id,
  r.started_at, r.ended_at,
  (select count(*)::int from tether_steps s where s.run_id = r.id) as steps,
  (select sum(coalesce(s.output->'answer'->>'cost', s.output->>'cost')::float) from tether_steps s where s.run_id = r.id and s.name like 'agent%') as cost,
  (select count(*)::int from tether_events e where e.run_id = r.id and e.kind = 'resumed') as resumes,
  (select e.kind || ': ' || e.detail from tether_events e where e.run_id = r.id order by e.at desc, e.id desc limit 1) as latest`

export class RunsRepo extends Context.Service<
  RunsRepo,
  {
    readonly boot: string
    start(run: {
      readonly id: string
      readonly workflow: string
      readonly trigger: string
      readonly input: unknown
      readonly traceId: string
    }): Effect.Effect<"new" | "resumed" | "same", RunsRepoError>
    announce(run: {
      readonly id: string
      readonly workflow: string
      readonly trigger: string
      readonly input: unknown
    }): Effect.Effect<void, RunsRepoError>
    finish(
      id: string,
      outcome: {
        readonly status: "done" | "failed" | "cancelled"
        readonly output: unknown
        readonly error: string | null
      }
    ): Effect.Effect<void, RunsRepoError>
    step(step: {
      readonly runId: string
      readonly name: string
      readonly status: "running" | "done" | "accepted" | "failed"
      readonly ms: number
      readonly detail: string
      readonly output: unknown
      readonly traceId: string
      readonly spanId: string
      readonly startedAt: number
    }): Effect.Effect<void, RunsRepoError>
    attemptStart(attempt: {
      readonly runId: string
      readonly step: string
      readonly input: unknown
      readonly startedAt: number
    }): Effect.Effect<number, RunsRepoError>
    attemptEnd(attempt: AttemptEnd): Effect.Effect<void, RunsRepoError>
    event(runId: string, kind: string, detail: string): Effect.Effect<void, RunsRepoError>
    eventOnce(runId: string, kind: string, detail: string): Effect.Effect<void, RunsRepoError>
    cancelling(runId: string, reason: string): Effect.Effect<boolean, RunsRepoError>
    deliver(runId: string, message: string, source: string): Effect.Effect<boolean, RunsRepoError>
    listening(runId: string): Effect.Effect<Option.Option<string>, RunsRepoError>
    take(runId: string): Effect.Effect<ReadonlyArray<string>, RunsRepoError>
    exists(runId: string): Effect.Effect<boolean, RunsRepoError>
    search(query: string, limit: number): Effect.Effect<ReadonlyArray<RunRow>, RunsRepoError>
    unfinished(workflow: string): Effect.Effect<ReadonlyArray<RunRow>, RunsRepoError>
    since(from: Date): Effect.Effect<ReadonlyArray<RunRow>, RunsRepoError>
    unannounced(to: AnnouncedTo, from: Date): Effect.Effect<ReadonlyArray<FailedRun>, RunsRepoError>
    find(id: string): Effect.Effect<
      Option.Option<{
        readonly run: RunRow
        readonly steps: ReadonlyArray<StepRow>
        readonly events: ReadonlyArray<EventRow>
        readonly attempts: ReadonlyArray<AttemptRow>
      }>,
      RunsRepoError
    >
  }
>()("tether/server/RunsRepo") {
  static readonly layer = Layer.effect(
    RunsRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const boot = yield* (yield* SecureRandom.SecureRandom).uuidV4()

      yield* sql`create table if not exists tether_runs (
        id text primary key,
        workflow text not null,
        trigger text not null,
        status text not null,
        input jsonb not null,
        output jsonb,
        error text,
        trace_id text,
        started_at timestamptz not null default now(),
        ended_at timestamptz
      )`.pipe(Effect.orDie)
      yield* sql`alter table tether_runs add column if not exists boot text`.pipe(Effect.orDie)
      yield* sql`create table if not exists tether_steps (
        run_id text not null references tether_runs(id) on delete cascade,
        name text not null,
        ms double precision not null,
        detail text not null,
        output jsonb,
        trace_id text,
        span_id text,
        started_at timestamptz not null,
        primary key (run_id, name)
      )`.pipe(Effect.orDie)
      yield* sql`alter table tether_steps add column if not exists attempts int not null default 1`.pipe(Effect.orDie)
      yield* sql`alter table tether_steps add column if not exists status text not null default 'done'`.pipe(
        Effect.orDie
      )
      yield* sql`create table if not exists tether_events (
        id bigserial primary key,
        run_id text not null,
        at timestamptz not null default now(),
        kind text not null,
        detail text not null
      )`.pipe(Effect.orDie)
      yield* sql`create index if not exists tether_events_run on tether_events (run_id, at)`.pipe(Effect.orDie)
      yield* sql`create table if not exists tether_attempts (
        run_id text not null references tether_runs(id) on delete cascade,
        step text not null,
        n int not null,
        reason text not null,
        input jsonb,
        started_at timestamptz not null,
        ended_at timestamptz,
        boot text not null,
        status text not null,
        output jsonb,
        failure jsonb,
        primary key (run_id, step, n)
      )`.pipe(Effect.orDie)
      yield* sql`create table if not exists tether_inbox (
        id bigserial primary key,
        run_id text not null,
        message text not null,
        taken boolean not null default false,
        at timestamptz not null default now()
      )`.pipe(Effect.orDie)
      yield* sql`alter table tether_inbox add column if not exists source text`.pipe(Effect.orDie)
      yield* sql`create unique index if not exists tether_inbox_source on tether_inbox (run_id, source)`.pipe(
        Effect.orDie
      )
      yield* sql`create index if not exists tether_runs_search on tether_runs using gin (to_tsvector('english', workflow || ' ' || trigger || ' ' || input::text || ' ' || coalesce(output::text, '') || ' ' || coalesce(error, '')))`.pipe(
        Effect.orDie
      )
      yield* sql`create index if not exists tether_steps_search on tether_steps using gin (to_tsvector('english', name || ' ' || detail || ' ' || coalesce(output::text, '')))`.pipe(
        Effect.orDie
      )

      const decodeRuns = Schema.decodeUnknownEffect(Schema.Array(RunRow))
      const decodeFailed = Schema.decodeUnknownEffect(Schema.Array(FailedRun))
      const decodeSteps = Schema.decodeUnknownEffect(Schema.Array(StepRow))
      const decodeEvents = Schema.decodeUnknownEffect(Schema.Array(EventRow))
      const decodeAttempts = Schema.decodeUnknownEffect(Schema.Array(AttemptRow))

      const decodeLatest = Schema.decodeUnknownEffect(
        Schema.Array(Schema.Struct({ n: Schema.Finite, status: Schema.String }))
      )

      const decodeBoots = Schema.decodeUnknownEffect(
        Schema.Array(Schema.Struct({ boot: Schema.NullOr(Schema.String) }))
      )

      const decodeMessages = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ message: Schema.String })))

      const start = Effect.fn("RunsRepo.start")(
        function* (run: {
          readonly id: string
          readonly workflow: string
          readonly trigger: string
          readonly input: unknown
          readonly traceId: string
        }) {
          const before = yield* sql`select boot from tether_runs where id = ${run.id}`.pipe(Effect.flatMap(decodeBoots))
          yield* sql`insert into tether_runs (id, workflow, trigger, status, input, trace_id, boot)
              values (${run.id}, ${run.workflow}, ${run.trigger}, 'running', ${yield* encodeJson(run.input)}::jsonb, ${run.traceId}, ${boot})
              on conflict (id) do update set boot = ${boot}, trace_id = coalesce(tether_runs.trace_id, excluded.trace_id)`
          const previous = before[0]

          if (previous === undefined) return "new" as const

          if (previous.boot === null) return "new" as const

          return previous.boot === boot ? ("same" as const) : ("resumed" as const)
        },
        Effect.mapError(failure("record a run"))
      )

      const announce = Effect.fn("RunsRepo.announce")(
        function* (run: {
          readonly id: string
          readonly workflow: string
          readonly trigger: string
          readonly input: unknown
        }) {
          yield* sql`insert into tether_runs (id, workflow, trigger, status, input)
              values (${run.id}, ${run.workflow}, ${run.trigger}, 'running', ${yield* encodeJson(run.input)}::jsonb)
              on conflict (id) do nothing`
        },
        Effect.mapError(failure("record a run"))
      )

      const attemptStart = Effect.fn("RunsRepo.attemptStart")(
        function* (attempt: {
          readonly runId: string
          readonly step: string
          readonly input: unknown
          readonly startedAt: number
        }) {
          yield* sql`update tether_attempts set status = 'interrupted',
              failure = jsonb_build_object('tag', 'Interrupted', 'kind', 'interrupt',
                'message', 'server process ' || boot || ' stopped before this attempt finished')
              where run_id = ${attempt.runId} and step = ${attempt.step} and status = 'running'`

          const latest = (yield* sql`select n, status from tether_attempts
              where run_id = ${attempt.runId} and step = ${attempt.step} order by n desc limit 1`.pipe(
            Effect.flatMap(decodeLatest)
          ))[0]

          const n = (latest?.n ?? 0) + 1
          yield* sql`insert into tether_attempts (run_id, step, n, reason, input, started_at, boot, status)
              values (${attempt.runId}, ${attempt.step}, ${n}, ${reasonAfter(latest?.status)},
                      ${yield* encodeJson(attempt.input ?? null)}::jsonb, to_timestamp(${attempt.startedAt / 1000}), ${boot}, 'running')`

          return n
        },
        sql.withTransaction,
        Effect.mapError(failure("start an attempt"))
      )

      const cancelling = Effect.fn("RunsRepo.cancelling")(
        function* (runId: string, reason: string) {
          yield* sql`select pg_advisory_xact_lock(hashtext(${runId}))`

          const written = yield* sql`insert into tether_events (run_id, kind, detail)
              select ${runId}, 'cancelling', ${reason}
              where not exists (select 1 from tether_events where run_id = ${runId} and kind = 'cancelling')
              returning detail as message`.pipe(Effect.flatMap(decodeMessages))

          return written.length > 0
        },
        sql.withTransaction,
        Effect.mapError(failure("record a cancel"))
      )

      const attemptEnd = Effect.fn("RunsRepo.attemptEnd")(
        function* (attempt: AttemptEnd) {
          yield* sql`update tether_attempts set status = ${attempt.status}, ended_at = to_timestamp(${attempt.endedAt / 1000}),
              output = ${yield* encodeJson(attempt.output ?? null)}::jsonb,
              failure = ${yield* encodeJson(attempt.failure ?? null)}::jsonb
              where run_id = ${attempt.runId} and step = ${attempt.step} and n = ${attempt.n}`
        },
        Effect.mapError(failure("finish an attempt"))
      )

      return RunsRepo.of({
        boot,
        start,
        announce,
        attemptStart,
        attemptEnd,
        cancelling,
        finish: (id, outcome) =>
          sql`update tether_runs set status = ${outcome.status}, output = ${JSON.stringify(outcome.output ?? null)}::jsonb,
              error = ${outcome.error}, ended_at = now() where id = ${id} and ended_at is null`.pipe(
            Effect.asVoid,
            Effect.mapError(failure("finish a run"))
          ),
        step: (step) =>
          sql`insert into tether_steps (run_id, name, status, ms, detail, output, trace_id, span_id, started_at)
              values (${step.runId}, ${step.name}, ${step.status}, ${step.ms}, ${step.detail}, ${JSON.stringify(step.output ?? null)}::jsonb,
                      ${step.traceId}, ${step.spanId}, to_timestamp(${step.startedAt / 1000}))
              on conflict (run_id, name) do update set status = excluded.status,
                ms = (extract(epoch from excluded.started_at) * 1000 + excluded.ms) - extract(epoch from least(tether_steps.started_at, excluded.started_at)) * 1000,
                detail = excluded.detail, output = excluded.output, trace_id = excluded.trace_id, span_id = excluded.span_id,
                started_at = least(tether_steps.started_at, excluded.started_at),
                attempts = tether_steps.attempts + (case when excluded.status = 'running' then 1 else 0 end)`.pipe(
            Effect.asVoid,
            Effect.mapError(failure("record a step"))
          ),
        event: (runId, kind, detail) =>
          sql`insert into tether_events (run_id, kind, detail) values (${runId}, ${kind}, ${detail})`.pipe(
            Effect.asVoid,
            Effect.mapError(failure("record an event"))
          ),
        eventOnce: (runId, kind, detail) =>
          sql`insert into tether_events (run_id, kind, detail)
              select ${runId}, ${kind}, ${detail}
              where not exists (select 1 from tether_events where run_id = ${runId} and kind = ${kind} and detail = ${detail})`.pipe(
            Effect.asVoid,
            Effect.mapError(failure("record an event"))
          ),
        deliver: (runId, message, source) =>
          sql`insert into tether_inbox (run_id, message, source) values (${runId}, ${message}, ${source})
              on conflict (run_id, source) do nothing returning message`.pipe(
            Effect.flatMap(decodeMessages),
            Effect.mapBoth({ onSuccess: (rows) => rows.length > 0, onFailure: failure("deliver a message") })
          ),
        listening: (runId) =>
          sql`select detail as message from tether_events where run_id = ${runId} and kind = 'listening' order by at desc, id desc limit 1`.pipe(
            Effect.flatMap(decodeMessages),
            Effect.mapBoth({
              onSuccess: (rows) => Option.map(Option.fromNullishOr(rows[0]), (row) => row.message),
              onFailure: failure("find what a run is waiting for")
            })
          ),
        take: (runId) =>
          sql`update tether_inbox set taken = true where run_id = ${runId} and not taken returning message`.pipe(
            Effect.flatMap(decodeMessages),
            Effect.mapBoth({
              onSuccess: (rows) => rows.map((row) => row.message),
              onFailure: failure("read the inbox")
            })
          ),
        exists: (runId) =>
          sql`select boot from tether_runs where id = ${runId} and ended_at is null`.pipe(
            Effect.flatMap(decodeBoots),
            Effect.mapBoth({ onSuccess: (rows) => rows.length > 0, onFailure: failure("look up a run") })
          ),
        search: (query, limit) =>
          (String.trim(query) === ""
            ? sql.unsafe(`select ${runColumns} from tether_runs r order by r.started_at desc limit ${limit}`)
            : sql.unsafe(
                `select ${runColumns} from tether_runs r
                 where to_tsvector('english', r.workflow || ' ' || r.trigger || ' ' || r.input::text || ' ' || coalesce(r.output::text, '') || ' ' || coalesce(r.error, '')) @@ websearch_to_tsquery('english', $1)
                    or r.id ilike $2 or r.trigger ilike $2
                    or exists (select 1 from tether_events e where e.run_id = r.id and (e.kind ilike $2 or e.detail ilike $2))
                    or exists (select 1 from tether_steps s where s.run_id = r.id and
                      (to_tsvector('english', s.name || ' ' || s.detail || ' ' || coalesce(s.output::text, '')) @@ websearch_to_tsquery('english', $1)
                       or s.output::text ilike $2))
                 order by r.started_at desc limit ${limit}`,
                [query, `%${query}%`]
              )
          ).pipe(Effect.flatMap(decodeRuns), Effect.mapError(failure("search runs"))),
        unfinished: (workflow) =>
          sql
            .unsafe(
              `select ${runColumns} from tether_runs r where r.workflow = $1 and r.ended_at is null order by r.started_at`,
              [workflow]
            )
            .pipe(Effect.flatMap(decodeRuns), Effect.mapError(failure("list unfinished runs"))),
        since: (from) =>
          sql
            .unsafe(
              `select ${runColumns} from tether_runs r
               where r.started_at >= $1 or r.ended_at >= $1 or r.ended_at is null
               order by r.started_at`,
              [from]
            )
            .pipe(Effect.flatMap(decodeRuns), Effect.mapError(failure("list recent runs"))),
        unannounced: (to, from) =>
          sql
            .unsafe(
              `select ${runColumns},
                 (select s.name from tether_steps s where s.run_id = r.id and s.status = 'failed'
                  order by s.started_at desc limit 1) as failed_step
               from tether_runs r
               where r.status = 'failed' and r.ended_at >= $1
                 and not exists (select 1 from tether_events e where e.run_id = r.id
                   and ((e.kind = 'announced' and e.detail = $2)
                     or (e.kind = 'announce refused' and starts_with(e.detail, $2 || ': '))))
               order by r.ended_at`,
              [from, to]
            )
            .pipe(Effect.flatMap(decodeFailed), Effect.mapError(failure("list failed runs to announce"))),
        find: (id) =>
          Effect.gen(function* () {
            const runs = yield* sql
              .unsafe(`select ${runColumns} from tether_runs r where r.id = $1`, [id])
              .pipe(Effect.flatMap(decodeRuns))

            const steps =
              yield* sql`select name, ms, detail, output::text as output, trace_id, span_id, started_at, attempts, status
                from tether_steps where run_id = ${id} order by started_at`.pipe(Effect.flatMap(decodeSteps))

            const events =
              yield* sql`select at, kind, detail from tether_events where run_id = ${id} order by at, id`.pipe(
                Effect.flatMap(decodeEvents)
              )

            const attempts =
              yield* sql`select step, n, reason, input::text as input, started_at, ended_at, boot, status,
                  output::text as output, failure::text as failure
                from tether_attempts where run_id = ${id} order by started_at, n`.pipe(Effect.flatMap(decodeAttempts))

            return Option.map(Option.fromNullishOr(runs[0]), (run) => ({ run, steps, events, attempts }))
          }).pipe(Effect.mapError(failure("read a run")))
      })
    })
  )
}
