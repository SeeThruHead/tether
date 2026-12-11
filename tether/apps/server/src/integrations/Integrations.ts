import type { IntegrationName } from "./Integration.ts"
import type { CredentialReference } from "./Integration.ts"
import { Array, Context, Data, DateTime, Effect, Layer, type Redacted, type Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import {
  type Credential,
  Source,
  CredentialId,
  type Integration,
  IntegrationId,
  type IntegrationKind,
  IntegrationsError,
  isActive
} from "./Integration.ts"
import { IntegrationsRepo } from "./IntegrationsRepo.ts"
import { SecretKey } from "./SecretKey.ts"
import { Sources } from "./Sources.ts"

export type NewSecret = Data.TaggedEnum<{
  Value: { readonly value: Redacted.Redacted }
  Reference: { readonly reference: CredentialReference }
}>

export const NewSecret = Data.taggedEnum<NewSecret>()

export type NewCredential = {
  readonly label: string
  readonly secret: NewSecret
  readonly expiresAt: Date | null
}

export type InUse = { readonly credential: CredentialId; readonly value: Redacted.Redacted }

const none = (kind: IntegrationKind, detail: string) =>
  new IntegrationsError({ action: `find a ${kind} credential`, detail })

export class Integrations extends Context.Service<
  Integrations,
  {
    list: Effect.Effect<
      ReadonlyArray<{ readonly integration: Integration; readonly credentials: ReadonlyArray<Credential> }>,
      IntegrationsError
    >
    add(
      kind: IntegrationKind,
      name: IntegrationName,
      settings: Readonly<Record<string, Schema.Json>>
    ): Effect.Effect<Integration, IntegrationsError>
    addCredential(integration: Integration, credential: NewCredential): Effect.Effect<CredentialId, IntegrationsError>
    expire(credential: CredentialId, at: Date): Effect.Effect<void, IntegrationsError>
    current(integration: Integration, usedBy: string): Effect.Effect<InUse, IntegrationsError>
    seed(
      kind: IntegrationKind,
      name: IntegrationName,
      reference: CredentialReference,
      label: string
    ): Effect.Effect<boolean, IntegrationsError>
  }
>()("tether/server/Integrations") {
  static readonly layer = Layer.effect(
    Integrations,
    Effect.gen(function* () {
      const repo = yield* IntegrationsRepo
      const key = yield* SecretKey
      const sources = yield* Sources
      const random = yield* SecureRandom.SecureRandom

      const newId = Effect.orDie(random.uuidV7())

      const valueOf = (credential: Credential) =>
        Source.match(credential.source, {
          Value: ({ sealed }) => key.open(sealed),
          Reference: ({ reference }) => sources.resolve(reference)
        })

      const sourceOf = (secret: NewSecret): Effect.Effect<Source, IntegrationsError> =>
        NewSecret.$match(secret, {
          Value: ({ value }) => Effect.map(key.seal(value), (sealed) => Source.cases.Value.make({ sealed })),
          Reference: ({ reference }) => Effect.succeed(Source.cases.Reference.make({ reference }))
        })

      const list = Effect.flatMap(repo.list, (integrations) =>
        Effect.forEach(integrations, (integration) =>
          Effect.map(repo.credentials(integration.id), (credentials) => ({ integration, credentials }))
        )
      )

      const add = Effect.fn("Integrations.add")(function* (
        kind: IntegrationKind,
        name: IntegrationName,
        settings: Readonly<Record<string, Schema.Json>>
      ) {
        const fresh = yield* newId
        const id = IntegrationId.make(fresh)
        yield* repo.create({ id, kind, name, settings })
        const at = yield* DateTime.now

        return { id, kind, name, settings, createdAt: DateTime.toDateUtc(at) }
      })

      const addCredential = Effect.fn("Integrations.addCredential")(function* (
        integration: Integration,
        credential: NewCredential
      ) {
        const fresh = yield* newId
        const id = CredentialId.make(fresh)
        const source = yield* sourceOf(credential.secret)
        yield* repo.addCredential({
          id,
          integration: integration.id,
          label: credential.label,
          source,
          expiresAt: credential.expiresAt
        })

        return id
      })

      const current = Effect.fn("Integrations.current")(function* (integration: Integration, usedBy: string) {
        const at = yield* DateTime.now
        const now = DateTime.toDateUtc(at)
        const credentials = yield* repo.credentials(integration.id)

        const active = yield* Effect.fromOption(
          Array.findFirst(credentials, (credential) => isActive(credential, now))
        ).pipe(Effect.mapError(() => none(integration.kind, `every credential of ${integration.name} has expired`)))

        const value = yield* valueOf(active)
        yield* repo.used(active.id, usedBy)

        return { credential: active.id, value }
      })

      const seed = Effect.fn("Integrations.seed")(function* (
        kind: IntegrationKind,
        name: IntegrationName,
        reference: CredentialReference,
        label: string
      ) {
        const integration = yield* newId
        const credential = yield* newId

        return yield* repo.seed({
          integration: IntegrationId.make(integration),
          kind,
          name,
          credential: CredentialId.make(credential),
          label,
          reference
        })
      })

      return Integrations.of({
        seed,
        list,
        add,
        addCredential,
        expire: (credential, at) => repo.expire(credential, at),
        current
      })
    })
  )
}
