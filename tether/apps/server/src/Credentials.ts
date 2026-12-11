import { ProvisionerError } from "@tether/provisioner-client"
import { Context, Effect, Layer, Record, type Redacted, Schema } from "effect"

export const SecretName = Schema.NonEmptyString.pipe(Schema.brand("SecretName"))

export type SecretName = typeof SecretName.Type

export class Credentials extends Context.Service<
  Credentials,
  { resolve(secret: SecretName): Effect.Effect<Redacted.Redacted, ProvisionerError> }
>()("tether/server/Credentials") {
  static readonly fromRecord = (secrets: Readonly<Record<SecretName, Redacted.Redacted>>) =>
    Layer.succeed(
      Credentials,
      Credentials.of({
        resolve: (secret) =>
          Effect.fromOption(Record.get(secrets, secret)).pipe(
            Effect.mapError(
              () => new ProvisionerError({ action: `find the secret ${secret}`, detail: "no secret has that name" })
            )
          )
      })
    )
}
