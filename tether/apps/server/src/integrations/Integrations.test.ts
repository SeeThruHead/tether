import { IntegrationName } from "./Integration.ts"
import { CredentialReference, Source } from "./Integration.ts"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, DateTime, Effect, Layer, Option, Redacted, Schema, String } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { testDatabase } from "../testing.fixtures.ts"
import { Integrations } from "./Integrations.ts"
import { IntegrationsRepo } from "./IntegrationsRepo.ts"
import { SecretKey } from "./SecretKey.ts"
import { Sources } from "./Sources.ts"
import { SqlClient } from "effect/sql"
import { Credentials, SecretName } from "../Credentials.ts"
import { GitHubApps } from "./GitHubApp.ts"
import { bindings, fromIntegrations, seedFromEnvironment, seeds } from "./IntegrationCredentials.ts"

const keyOf = (byte: number) => Redacted.make(Base64.encode(new Uint8Array(32).fill(byte)))

const isBaoRead = (request: { readonly url: string; readonly headers: Readonly<Record<string, string>> }) =>
  String.endsWith("/v1/operator/data/tether/gitea")(request.url) && request.headers["x-vault-token"] === "bao-token"

const openBao = HttpClient.make((request) =>
  Effect.succeed(
    HttpClientResponse.fromWeb(
      request,
      isBaoRead(request)
        ? Response.json({ data: { data: { value: "from-openbao" } } })
        : new Response("forbidden", { status: 403 })
    )
  )
)

const environment = ConfigProvider.layer(ConfigProvider.fromEnv({ env: { TETHER_TEST_GITEA: "from-env" } }))

const layerWith = (key: Redacted.Redacted) =>
  Layer.mergeAll(
    Integrations.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          IntegrationsRepo.layer.pipe(Layer.provide(testDatabase), Layer.orDie),
          SecretKey.layer(key).pipe(Layer.orDie),
          Sources.layer({
            openbao: Option.some({ address: "http://bao.test", token: Redacted.make("bao-token") })
          }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, openBao)))
        )
      ),
      Layer.provideMerge(BunCrypto.layer)
    ),
    environment
  )

const unique = Effect.gen(function* () {
  const id = yield* Effect.orDie((yield* SecureRandom.SecureRandom).uuidV4())

  return IntegrationName.make(`test-${id}`)
})

const value = (text: string) => ({ _tag: "Value" as const, value: Redacted.make(text) })

const reference = (text: string) => ({ _tag: "Reference" as const, reference: CredentialReference.make(text) })

const hoursAgo = (hours: number) =>
  Effect.map(DateTime.now, (now) => DateTime.toDateUtc(DateTime.subtract(now, { hours })))

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

const sealWith = (byte: number, text: string) =>
  Effect.provide(
    Effect.gen(function* () {
      return yield* (yield* SecretKey).seal(Redacted.make(text))
    }),
    SecretKey.layer(keyOf(byte))
  )

const openWith = (byte: number, sealed: string) =>
  Effect.provide(
    Effect.gen(function* () {
      return yield* (yield* SecretKey).open(sealed)
    }),
    SecretKey.layer(keyOf(byte))
  )

describe("Integrations", () => {
  it.effect("uses the newest live credential, falls back when it expires, and says so when all have", () =>
    Effect.gen(function* () {
      const integrations = yield* Integrations
      const name = yield* unique
      const integration = yield* integrations.add("gitea", name, {})

      const old = yield* integrations.addCredential(integration, {
        label: "old",
        secret: value("token-old"),
        expiresAt: null
      })

      const fresh = yield* integrations.addCredential(integration, {
        label: "new",
        secret: value("token-new"),
        expiresAt: null
      })

      const past = yield* hoursAgo(1)

      const first = yield* integrations.current(integration, "test")
      yield* integrations.expire(fresh, past)
      const second = yield* integrations.current(integration, "test")
      yield* integrations.expire(old, past)
      const none = yield* Effect.flip(integrations.current(integration, "test"))

      expect([first.credential, Redacted.value(first.value)]).toEqual([fresh, "token-new"])
      expect([second.credential, Redacted.value(second.value)]).toEqual([old, "token-old"])
      expect(none.message).toMatch(/every credential of test-.* has expired/)
    }).pipe(Effect.provide(layerWith(keyOf(1))))
  )

  it.effect("keeps values sealed at rest and records who used a credential", () =>
    Effect.gen(function* () {
      const integrations = yield* Integrations
      const name = yield* unique
      const integration = yield* integrations.add("discord", name, { channel: "C1" })
      yield* integrations.addCredential(integration, { label: "bot", secret: value("discord-secret"), expiresAt: null })
      yield* integrations.current(integration, "run-42")
      const listed = yield* integrations.list
      const mine = listed.find((entry) => entry.integration.name === name)
      const [credential] = mine?.credentials ?? []
      const everything = yield* encodeJson(listed)

      expect(mine?.integration.settings).toEqual({ channel: "C1" })
      expect(
        Option.fromNullishOr(credential?.source).pipe(
          Option.filter(Source.guards.Value),
          Option.match({ onNone: () => "", onSome: (source) => source.sealed })
        )
      ).toMatch(/^v1:/)
      expect(everything).not.toContain("discord-secret")
      expect(credential?.lastUsedBy).toBe("run-42")
    }).pipe(Effect.provide(layerWith(keyOf(2))))
  )

  it.effect("reads references from the environment and from OpenBao when they are used", () =>
    Effect.gen(function* () {
      const integrations = yield* Integrations
      const slack = yield* unique
      const fromEnv = yield* integrations.add("slack", slack, {})
      yield* integrations.addCredential(fromEnv, {
        label: "env",
        secret: reference("env:TETHER_TEST_GITEA"),
        expiresAt: null
      })
      const envValue = yield* integrations.current(fromEnv, "test")
      const app = yield* unique
      const fromBao = yield* integrations.add("github-app", app, {})
      yield* integrations.addCredential(fromBao, {
        label: "bao",
        secret: reference("openbao:operator/tether/gitea"),
        expiresAt: null
      })
      const baoValue = yield* integrations.current(fromBao, "test")

      expect(Redacted.value(envValue.value)).toBe("from-env")
      expect(Redacted.value(baoValue.value)).toBe("from-openbao")
    }).pipe(Effect.provide(layerWith(keyOf(3))))
  )

  it.effect("cannot open a value sealed under another key", () =>
    Effect.gen(function* () {
      const sealed = yield* sealWith(4, "secret")
      const opened = yield* openWith(4, sealed)
      const error = yield* Effect.flip(openWith(5, sealed))

      expect(Redacted.value(opened)).toBe("secret")
      expect(error.message).toMatch(/wrong TETHER_SECRET_KEY/)
    })
  )
})

const names = {
  githubApi: SecretName.make("github-api"),
  githubGit: SecretName.make("github-git"),
  gitea: SecretName.make("gitea"),
  anthropic: SecretName.make("anthropic")
}

const store = Integrations.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      IntegrationsRepo.layer.pipe(Layer.provide(testDatabase), Layer.orDie),
      SecretKey.layer(Redacted.make(Base64.encode(new Uint8Array(32).fill(7)))).pipe(Layer.orDie),
      Sources.layer({ openbao: Option.none() }).pipe(Layer.provide(FetchHttpClient.layer)),
      GitHubApps.layer({ api: "http://github.invalid" }).pipe(Layer.provide(FetchHttpClient.layer))
    )
  ),
  Layer.provideMerge(BunCrypto.layer),
  Layer.provideMerge(testDatabase)
)

const credentials = fromIntegrations(bindings(names), {
  [names.githubApi]: Redacted.make("token from-env"),
  [names.gitea]: Redacted.make("Basic from-env")
}).pipe(Layer.provideMerge(store))

const seededEnvironment = ConfigProvider.layer(
  ConfigProvider.fromEnv({ env: { TETHER_GITEA_TOKEN: "gitea-from-env" } })
)

const emptied = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* Effect.orDie(sql`delete from tether_integrations`)
})

const basic = (user: string, token: string) => `Basic ${Base64.encode(`${user}:${token}`)}`

describe("credentials from integrations", () => {
  it.effect("sets up an integration from each environment token once, as a reference, never a copy", () =>
    Effect.gen(function* () {
      yield* emptied
      yield* seedFromEnvironment(seeds)
      yield* seedFromEnvironment(seeds)
      const listed = yield* (yield* Integrations).list
      const [gitea] = listed

      expect(listed.map((entry) => entry.integration.kind)).toEqual(["gitea"])
      expect(gitea?.credentials.map((credential) => credential.source)).toEqual([
        { _tag: "Reference", reference: "env:TETHER_GITEA_TOKEN" }
      ])
    }).pipe(Effect.provide([store, seededEnvironment]))
  )

  it.effect("resolves a ward credential from its integration and falls back to the setting when none exists", () =>
    Effect.gen(function* () {
      yield* emptied
      const integrations = yield* Integrations
      const gitea = yield* integrations.add("gitea", IntegrationName.make("gitea"), {})
      yield* integrations.addCredential(gitea, {
        label: "pasted",
        secret: { _tag: "Value", value: Redacted.make("gitea-token") },
        expiresAt: null
      })
      const resolved = yield* (yield* Credentials).resolve(names.gitea)
      const fallback = yield* (yield* Credentials).resolve(names.githubApi)
      const missing = yield* Effect.flip((yield* Credentials).resolve(names.githubGit))

      expect(Redacted.value(resolved)).toBe(basic("tether-bot", "gitea-token"))
      expect(Redacted.value(fallback)).toBe("token from-env")
      expect(missing.message).toMatch(/no integration or setting holds it/)
    }).pipe(Effect.provide(credentials))
  )
})
