import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager"
import { Config, ConfigProvider, Effect, Layer, Option, Predicate, Schema } from "effect"

export class SecretsError extends Schema.TaggedError<SecretsError, { readonly brand: unique symbol }>()(
  "SecretsError",
  { secret: Schema.String, detail: Schema.String }
) {
  override get message() {
    return `could not read the secret ${this.secret}: ${this.detail}`
  }
}

const Settings = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))

const messageOf = (thrown: Option.Option<Error>): string =>
  Option.match(thrown, { onNone: () => "it failed without saying why", onSome: (error) => error.message })

export const providerFrom = Effect.fnUntraced(function* (client: SecretsManagerClient, secret: string) {
  const found = yield* Effect.tryPromise({
    try: (signal) => client.send(new GetSecretValueCommand({ SecretId: secret }), { abortSignal: signal }),
    catch: (cause) => new SecretsError({ secret, detail: messageOf(Option.liftPredicate(cause, Predicate.isError)) })
  })

  const settings = yield* Schema.decodeEffect(Settings)(found.SecretString ?? "").pipe(
    Effect.mapError(() => new SecretsError({ secret, detail: "it is not a JSON object of strings" }))
  )

  return ConfigProvider.fromEnvRecord(settings)
})

export const clientFor = (region: string, endpoint: Option.Option<string>) =>
  new SecretsManagerClient({
    region,
    ...Option.match(endpoint, { onNone: () => ({}), onSome: (url) => ({ endpoint: url }) })
  })

export const settingsFromSecret = Layer.unwrap(
  Effect.gen(function* () {
    const secret = yield* Config.option(Config.String("TETHER_SECRETS"))
    const region = yield* Config.String("AWS_REGION").pipe(Config.withDefault("us-east-1"))
    const endpoint = yield* Config.option(Config.String("TETHER_AWS_ENDPOINT"))

    return Option.match(secret, {
      onNone: () => Layer.empty,
      onSome: (id) => ConfigProvider.layerAdd(providerFrom(clientFor(region, endpoint), id))
    })
  })
)
