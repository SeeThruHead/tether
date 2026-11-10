import { DateTime, Option, Schema, String } from "effect"

export const TimeZone = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((zone: string) => Option.isSome(DateTime.zoneMakeNamed(zone)) || "not an IANA time zone")
  ),
  Schema.brand("TimeZone")
)
export type TimeZone = typeof TimeZone.Type

export const GitHubLogin = Schema.NonEmptyString.pipe(Schema.brand("GitHubLogin"))
export type GitHubLogin = typeof GitHubLogin.Type

export const IssueNumber = Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)), Schema.brand("IssueNumber"))
export type IssueNumber = typeof IssueNumber.Type

export const AppId = Schema.Int.pipe(Schema.brand("GitHubAppId"))
export type AppId = typeof AppId.Type

export const InstallationId = Schema.Int.pipe(Schema.brand("GitHubInstallationId"))
export type InstallationId = typeof InstallationId.Type

export const IntegrationName = Schema.NonEmptyString.pipe(Schema.brand("IntegrationName"))
export type IntegrationName = typeof IntegrationName.Type

const references = ["env:", "openbao:"]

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
