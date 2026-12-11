import { Schema, String } from "effect"

const references = ["env:", "openbao:"]

export const IntegrationName = Schema.NonEmptyString.pipe(Schema.brand("IntegrationName"))

export type IntegrationName = typeof IntegrationName.Type

export const CredentialReference = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (reference: string) =>
        references.some((scheme) => String.startsWith(scheme)(reference)) || "a reference starts with env: or openbao:"
    )
  ),
  Schema.brand("CredentialReference")
)

export type CredentialReference = typeof CredentialReference.Type

export const IntegrationId = Schema.NonEmptyString.pipe(Schema.brand("IntegrationId"))

export type IntegrationId = typeof IntegrationId.Type

export const CredentialId = Schema.NonEmptyString.pipe(Schema.brand("CredentialId"))

export type CredentialId = typeof CredentialId.Type

export const IntegrationKind = Schema.Literals(["github-app", "discord", "gitea", "slack", "anthropic"])

export type IntegrationKind = typeof IntegrationKind.Type

export const Integration = Schema.Struct({
  id: IntegrationId,
  kind: IntegrationKind,
  name: IntegrationName,
  settings: Schema.Record(Schema.String, Schema.Json),
  createdAt: Schema.Date
})

export type Integration = typeof Integration.Type

export const Source = Schema.TaggedUnion({
  Value: { sealed: Schema.String },
  Reference: { reference: CredentialReference }
})

export type Source = typeof Source.Type

export const Credential = Schema.Struct({
  id: CredentialId,
  integration: IntegrationId,
  label: Schema.String,
  source: Source,
  createdAt: Schema.Date,
  expiresAt: Schema.NullOr(Schema.Date),
  lastUsedAt: Schema.NullOr(Schema.Date),
  lastUsedBy: Schema.NullOr(Schema.String)
})

export type Credential = typeof Credential.Type

export class IntegrationsError extends Schema.TaggedError<IntegrationsError, { readonly brand: unique symbol }>()(
  "IntegrationsError",
  { action: Schema.String, detail: Schema.String, cause: Schema.optionalKey(Schema.Defect()) }
) {
  override get message() {
    return `could not ${this.action}: ${this.detail}`
  }
}

export const isActive = (credential: Credential, now: Date): boolean =>
  credential.expiresAt === null || credential.expiresAt.getTime() > now.getTime()
