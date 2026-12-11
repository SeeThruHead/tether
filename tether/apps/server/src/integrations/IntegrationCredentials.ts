import { IntegrationName } from "./Integration.ts"
import { CredentialReference } from "./Integration.ts"
import { ProvisionerError } from "@tether/provisioner-client"
import { Array, Config, Effect, Layer, Option, Record, Redacted } from "effect"
import { Credentials, type SecretName } from "../Credentials.ts"
import { basicFor, GitHubApps } from "./GitHubApp.ts"
import type { IntegrationKind } from "./Integration.ts"
import { Integrations } from "./Integrations.ts"

export type Binding = {
  readonly kind: IntegrationKind
  readonly shape: (token: Redacted.Redacted) => Redacted.Redacted
  readonly app: boolean
}

export const bindings = (names: {
  readonly githubApi: SecretName
  readonly githubGit: SecretName
  readonly gitea: SecretName
  readonly anthropic: SecretName
}): Readonly<Record<SecretName, Binding>> => ({
  [names.githubApi]: {
    kind: "github-app",
    app: true,
    shape: (token) => Redacted.make(`token ${Redacted.value(token)}`)
  },
  [names.githubGit]: { kind: "github-app", app: true, shape: (token) => basicFor("x-access-token", token) },
  [names.gitea]: { kind: "gitea", app: false, shape: (token) => basicFor("tether-bot", token) },
  [names.anthropic]: { kind: "anthropic", app: false, shape: (token) => token }
})

const refused = (secret: SecretName) => (error: { readonly message: string }) =>
  new ProvisionerError({ action: `find the secret ${secret}`, detail: error.message })

export const integrationToken = Effect.fnUntraced(function* (kind: IntegrationKind, usedBy: string) {
  const integrations = yield* Integrations
  const all = yield* integrations.list
  const found = Array.findFirst(all, (entry) => entry.integration.kind === kind)

  if (Option.isNone(found)) return Option.none<Redacted.Redacted>()
  const inUse = yield* integrations.current(found.value.integration, usedBy)

  if (kind !== "github-app") return Option.some(inUse.value)
  const minted = yield* (yield* GitHubApps).token(inUse.value)

  return Option.some(minted)
})

export const appRepos = Effect.fnUntraced(function* (usedBy: string) {
  const integrations = yield* Integrations
  const all = yield* integrations.list
  const found = Array.findFirst(all, (entry) => entry.integration.kind === "github-app")

  if (Option.isNone(found)) return []
  const inUse = yield* integrations.current(found.value.integration, usedBy)
  const repos = yield* (yield* GitHubApps).repos(inUse.value)

  return Array.map(repos, (repo) => ({ owner: repo.owner, repo: repo.repo }))
})

export const fromIntegrations = (
  table: Readonly<Record<SecretName, Binding>>,
  fallback: Readonly<Record<SecretName, Redacted.Redacted>>
) =>
  Layer.effect(
    Credentials,
    Effect.gen(function* () {
      const context = yield* Effect.context<Integrations | GitHubApps>()

      const resolve = Effect.fn("Credentials.resolve")(
        function* (secret: SecretName) {
          const binding = Record.get(table, secret)

          const fromStore = yield* Option.match(binding, {
            onNone: () => Effect.succeedNone,
            onSome: (bound) => Effect.map(integrationToken(bound.kind, "ward"), Option.map(bound.shape))
          })

          if (Option.isSome(fromStore)) return fromStore.value

          return yield* Effect.fromOption(Record.get(fallback, secret)).pipe(
            Effect.mapError(
              () =>
                new ProvisionerError({
                  action: `find the secret ${secret}`,
                  detail: "no integration or setting holds it"
                })
            )
          )
        },
        (effect, secret) => Effect.provide(Effect.mapError(effect, refused(secret)), context)
      )

      return Credentials.of({ resolve })
    })
  )

export type Seed = { readonly kind: IntegrationKind; readonly name: string; readonly env: string }

export const seeds: ReadonlyArray<Seed> = [
  { kind: "gitea", name: "gitea", env: "TETHER_GITEA_TOKEN" },
  { kind: "github-app", name: "github", env: "TETHER_GITHUB_APP" },
  { kind: "discord", name: "discord", env: "TETHER_DISCORD_TOKEN" },
  { kind: "slack", name: "slack", env: "TETHER_SLACK_BOT_TOKEN" },
  { kind: "anthropic", name: "anthropic", env: "TETHER_ANTHROPIC_TOKEN" }
]

const isSet = (name: string) =>
  Effect.map(Effect.option(Effect.orElseSucceed(Config.Redacted(name), () => Redacted.make(""))), (found) =>
    Option.exists(found, (value) => Redacted.value(value) !== "")
  )

export const seedFromEnvironment = Effect.fn("Integrations.seedFromEnvironment")(function* (
  wanted: ReadonlyArray<Seed>
) {
  const integrations = yield* Integrations
  const all = yield* integrations.list

  const missing = Array.filter(
    wanted,
    (seed) => !Array.some(all, (entry) => entry.integration.kind === seed.kind && entry.credentials.length > 0)
  )

  yield* Effect.forEach(
    missing,
    Effect.fnUntraced(function* (seed) {
      if (!(yield* isSet(seed.env))) return

      const created = yield* integrations.seed(
        seed.kind,
        IntegrationName.make(seed.name),
        CredentialReference.make(`env:${seed.env}`),
        `from ${seed.env}`
      )

      if (created) yield* Effect.logInfo(`set up the ${seed.kind} integration from ${seed.env}`)
    }),
    { discard: true }
  )
})
