import { SecretsManagerClient, type ServiceOutputTypes } from "@aws-sdk/client-secrets-manager"
import { describe, expect, it } from "@effect/vitest"
import { Config, ConfigProvider, Effect, Layer, Option, Predicate, Record } from "effect"
import { clientFor, providerFrom, settingsFromSecret } from "./Secrets.ts"

const secrets: Readonly<Record<string, string | undefined>> = {
  "tether/server": '{"TETHER_GITEA_TOKEN":"from-the-secret","TETHER_DATABASE_URL":"postgres://rds/tether"}',
  "tether/broken": "not json",
  "tether/binary": undefined
}

const fakeSecrets = () => {
  const client = new SecretsManagerClient({
    region: "us-east-1",
    credentials: { accessKeyId: "test", secretAccessKey: "test" }
  })

  client.middlewareStack.add(
    () => (args: { readonly input: unknown }) => {
      const id =
        Predicate.hasProperty(args.input, "SecretId") && Predicate.isString(args.input.SecretId)
          ? args.input.SecretId
          : ""

      if (id === "tether/thrown") return Promise.reject("nope")

      if (!Record.has(secrets, id)) return Promise.reject(new Error(`Secrets Manager can't find ${id}`))
      const output: ServiceOutputTypes = { $metadata: {}, SecretString: secrets[id] }

      return Promise.resolve({ output, response: {} })
    },
    { step: "initialize", name: "fakeSecrets" }
  )

  return client
}

const read = (provider: ConfigProvider.ConfigProvider) =>
  Effect.provide(
    Config.all({ gitea: Config.String("TETHER_GITEA_TOKEN"), port: Config.String("TETHER_PORT") }),
    ConfigProvider.layer(provider)
  )

describe("settings from a Secrets Manager secret", () => {
  it.effect("reads a secret holding a JSON object of settings, under the environment", () =>
    Effect.gen(function* () {
      const fromSecret = yield* providerFrom(fakeSecrets(), "tether/server")
      const both = ConfigProvider.orElse(ConfigProvider.fromEnvRecord({ TETHER_PORT: "7700" }), fromSecret)
      const settings = yield* read(both)

      expect(settings).toEqual({ gitea: "from-the-secret", port: "7700" })
    })
  )

  it.effect("says which secret it could not read and why", () =>
    Effect.gen(function* () {
      const client = fakeSecrets()
      const missing = yield* Effect.flip(providerFrom(client, "tether/none"))
      const broken = yield* Effect.flip(providerFrom(client, "tether/broken"))
      const binary = yield* Effect.flip(providerFrom(client, "tether/binary"))
      const thrown = yield* Effect.flip(providerFrom(client, "tether/thrown"))

      expect(missing.message).toBe("could not read the secret tether/none: Secrets Manager can't find tether/none")
      expect(broken.message).toBe("could not read the secret tether/broken: it is not a JSON object of strings")
      expect(binary.message).toBe("could not read the secret tether/binary: it is not a JSON object of strings")
      expect(thrown.message).toBe("could not read the secret tether/thrown: it failed without saying why")
    })
  )

  it.effect("adds nothing without TETHER_SECRETS, and reads the named secret when it is set", () =>
    Effect.gen(function* () {
      const plain = yield* Effect.provide(
        Config.String("TETHER_PORT"),
        settingsFromSecret.pipe(
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord({ TETHER_PORT: "1" })))
        )
      )

      const unreachable = yield* Effect.flip(
        Layer.build(
          settingsFromSecret.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({
                  TETHER_SECRETS: "tether/server",
                  TETHER_AWS_ENDPOINT: "http://127.0.0.1:9",
                  AWS_ACCESS_KEY_ID: "test",
                  AWS_SECRET_ACCESS_KEY: "test"
                })
              )
            )
          )
        ).pipe(Effect.scoped)
      )

      const region = yield* Effect.promise(() => clientFor("ca-central-1", Option.none()).config.region())

      expect(plain).toBe("1")
      expect(region).toBe("ca-central-1")
      expect(unreachable.message).toContain("could not read the secret tether/server")
    })
  )
})
