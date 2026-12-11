import type { IntegrationName } from "./Integration.ts"
import { CredentialReference } from "./Integration.ts"
import { Context, Effect, flow, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import {
  Credential,
  type CredentialId,
  Integration,
  type IntegrationId,
  type IntegrationKind,
  IntegrationsError,
  Source
} from "./Integration.ts"

const IntegrationRow = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  name: Schema.String,
  settings: Schema.Record(Schema.String, Schema.Json),
  created_at: Schema.Date
})

const CredentialRow = Schema.Struct({
  id: Schema.String,
  integration_id: Schema.String,
  label: Schema.String,
  sealed: Schema.NullOr(Schema.String),
  reference: Schema.NullOr(Schema.String),
  created_at: Schema.Date,
  expires_at: Schema.NullOr(Schema.Date),
  last_used_at: Schema.NullOr(Schema.Date),
  last_used_by: Schema.NullOr(Schema.String)
})

const integrationOf = (row: typeof IntegrationRow.Type) =>
  Schema.decodeUnknownEffect(Integration)({
    id: row.id,
    kind: row.kind,
    name: row.name,
    settings: row.settings,
    createdAt: row.created_at
  })

const sourceOf = (row: typeof CredentialRow.Type): Effect.Effect<Source, Schema.SchemaError> =>
  row.sealed === null
    ? Effect.map(Schema.decodeEffect(CredentialReference)(row.reference ?? ""), (reference) =>
        Source.cases.Reference.make({ reference })
      )
    : Effect.succeed(Source.cases.Value.make({ sealed: row.sealed }))

const credentialOf = (row: typeof CredentialRow.Type) =>
  Effect.flatMap(sourceOf(row), (source) =>
    Schema.decodeEffect(Credential)({
      id: row.id,
      integration: row.integration_id,
      label: row.label,
      source,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      lastUsedAt: row.last_used_at,
      lastUsedBy: row.last_used_by
    })
  )

const decodeIntegrationRows = Schema.decodeUnknownEffect(Schema.Array(IntegrationRow))

const decodeIntegrations = flow(decodeIntegrationRows, Effect.flatMap(Effect.forEach(integrationOf)))

const decodeCredentialRows = Schema.decodeUnknownEffect(Schema.Array(CredentialRow))

const decodeCredentials = flow(decodeCredentialRows, Effect.flatMap(Effect.forEach(credentialOf)))

const failure = (action: string) => (error: { readonly message: string }) =>
  new IntegrationsError({ action, detail: error.message, cause: error })

const integrationColumns = "id, kind, name, settings, created_at"

const credentialColumns =
  "id, integration_id, label, sealed, reference, created_at, expires_at, last_used_at, last_used_by"

export class IntegrationsRepo extends Context.Service<
  IntegrationsRepo,
  {
    create(integration: {
      readonly id: IntegrationId
      readonly kind: IntegrationKind
      readonly name: IntegrationName
      readonly settings: Readonly<Record<string, Schema.Json>>
    }): Effect.Effect<void, IntegrationsError>
    list: Effect.Effect<ReadonlyArray<Integration>, IntegrationsError>
    addCredential(credential: {
      readonly id: CredentialId
      readonly integration: IntegrationId
      readonly label: string
      readonly source: Source
      readonly expiresAt: Date | null
    }): Effect.Effect<void, IntegrationsError>
    credentials(integration: IntegrationId): Effect.Effect<ReadonlyArray<Credential>, IntegrationsError>
    expire(credential: CredentialId, at: Date): Effect.Effect<void, IntegrationsError>
    used(credential: CredentialId, by: string): Effect.Effect<void, IntegrationsError>
    seed(seed: {
      readonly integration: IntegrationId
      readonly kind: IntegrationKind
      readonly name: IntegrationName
      readonly credential: CredentialId
      readonly label: string
      readonly reference: CredentialReference
    }): Effect.Effect<boolean, IntegrationsError>
  }
>()("tether/server/IntegrationsRepo") {
  static readonly layer = Layer.effect(
    IntegrationsRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* sql`create table if not exists tether_integrations (
        id text primary key,
        kind text not null,
        name text not null,
        settings jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now(),
        unique (kind, name)
      )`
      yield* sql`create table if not exists tether_credentials (
        id text primary key,
        integration_id text not null references tether_integrations(id) on delete cascade,
        label text not null,
        sealed text,
        reference text,
        created_at timestamptz not null default clock_timestamp(),
        expires_at timestamptz,
        last_used_at timestamptz,
        last_used_by text,
        check ((sealed is null) <> (reference is null))
      )`

      return IntegrationsRepo.of({
        create: (integration) =>
          sql`insert into tether_integrations (id, kind, name, settings)
              values (${integration.id}, ${integration.kind}, ${integration.name}, ${JSON.stringify(integration.settings)}::jsonb)`.pipe(
            Effect.asVoid,
            Effect.mapError(failure(`add the ${integration.kind} integration ${integration.name}`))
          ),
        list: sql
          .unsafe(`select ${integrationColumns} from tether_integrations order by kind, name`)
          .pipe(Effect.flatMap(decodeIntegrations), Effect.mapError(failure("list integrations"))),
        addCredential: (credential) =>
          sql`insert into tether_credentials (id, integration_id, label, sealed, reference, expires_at)
              values (${credential.id}, ${credential.integration}, ${credential.label},
                      ${Source.guards.Value(credential.source) ? credential.source.sealed : null},
                      ${Source.guards.Reference(credential.source) ? credential.source.reference : null},
                      ${credential.expiresAt})`.pipe(Effect.asVoid, Effect.mapError(failure("add a credential"))),
        credentials: (integration) =>
          sql
            .unsafe(
              `select ${credentialColumns} from tether_credentials where integration_id = $1 order by created_at desc`,
              [integration]
            )
            .pipe(Effect.flatMap(decodeCredentials), Effect.mapError(failure("list credentials"))),
        expire: (credential, at) =>
          sql`update tether_credentials set expires_at = ${at} where id = ${credential}`.pipe(
            Effect.asVoid,
            Effect.mapError(failure("set a credential's expiry"))
          ),
        seed: (seed) =>
          sql<{ readonly id: string }>`with integration as (
                insert into tether_integrations (id, kind, name) values (${seed.integration}, ${seed.kind}, ${seed.name})
                on conflict (kind, name) do update set kind = excluded.kind
                returning id
              )
              insert into tether_credentials (id, integration_id, label, reference)
              select ${seed.credential}, integration.id, ${seed.label}, ${seed.reference} from integration
              where not exists (select 1 from tether_credentials c where c.integration_id = integration.id)
              returning id`.pipe(
            Effect.mapBoth({
              onSuccess: (rows) => rows.length > 0,
              onFailure: failure(`set up the ${seed.kind} integration`)
            })
          ),
        used: (credential, by) =>
          sql`update tether_credentials set last_used_at = now(), last_used_by = ${by} where id = ${credential}`.pipe(
            Effect.asVoid,
            Effect.mapError(failure("record a credential's use"))
          )
      })
    })
  )
}
