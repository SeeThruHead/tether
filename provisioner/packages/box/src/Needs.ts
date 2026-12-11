import { EgressProxy, SandboxError, type SandboxName } from "@tether/sandbox"
import { Context, Effect, Layer, Record, type Redacted, Schema } from "effect"

export { EgressProxy }

export const SecretName = Schema.NonEmptyString.pipe(Schema.brand("SecretName"))

export type SecretName = typeof SecretName.Type

export type Limit = { readonly cpus: number; readonly memoryGiB: number }

export type SecretFile = { readonly path: string; readonly value: Redacted.Redacted }

export class Credentials extends Context.Service<
  Credentials,
  { resolve(secret: SecretName): Effect.Effect<Redacted.Redacted, SandboxError> }
>()("tether/box/Credentials") {
  static readonly fromRecord = (secrets: Readonly<Record<SecretName, Redacted.Redacted>>) =>
    Layer.succeed(
      Credentials,
      Credentials.of({
        resolve: (secret) =>
          Effect.fromOption(Record.get(secrets, secret)).pipe(
            Effect.mapError(
              () => new SandboxError({ action: `find the secret ${secret}`, detail: "no secret has that name" })
            )
          )
      })
    )
}

export class Limits extends Context.Service<
  Limits,
  { apply(name: SandboxName, limit: Limit): Effect.Effect<void, SandboxError> }
>()("tether/box/Limits") {}

export class ReadOnlyPaths extends Context.Service<
  ReadOnlyPaths,
  { apply(name: SandboxName, paths: ReadonlyArray<string>): Effect.Effect<void, SandboxError> }
>()("tether/box/ReadOnlyPaths") {}

export class SecretFiles extends Context.Service<
  SecretFiles,
  { deliver(name: SandboxName, files: ReadonlyArray<SecretFile>): Effect.Effect<void, SandboxError> }
>()("tether/box/SecretFiles") {}

export type Need = "the egress proxy" | "credentials" | "limits" | "read-only paths" | "secret files"
