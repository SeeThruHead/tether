import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { ConfigProvider, DateTime, Effect, Layer, Option, Redacted, Schema, String } from "effect"
import { SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"
import { HttpClient, HttpClientResponse } from "effect/http"
import { testDatabase } from "../testing.fixtures.ts"
import { Integrations } from "./Integrations.ts"
import { IntegrationsRepo } from "./IntegrationsRepo.ts"
import { SecretKey } from "./SecretKey.ts"
import { Sources } from "./Sources.ts"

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
  return `test-${id}`
})

const value = (text: string) => ({ _tag: "Value" as const, value: Redacted.make(text) })

const reference = (text: string) => ({ _tag: "Reference" as const, reference: text })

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
      expect(credential?.source._tag === "Value" ? credential.source.sealed : "").toMatch(/^v1:/)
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
