import { Context, Effect, Layer, Option, Predicate, Redacted, String } from "effect"
import { Base64 } from "effect/encoding"
import { IntegrationsError } from "./Integration.ts"

const prefix = "v1:"

const ivBytes = 12

const encoder = new TextEncoder()

const decoder = new TextDecoder()

const failed = (action: string) => (cause: Error) => new IntegrationsError({ action, detail: cause.message, cause })

const cipherFailed = (action: string) => (thrown: Option.Option<Error>) =>
  new IntegrationsError({
    action,
    ...Option.match(thrown, {
      onNone: () => ({ detail: "the cipher failed" }),
      onSome: (error) => ({ detail: error.message, cause: error })
    })
  })

const thrownError = Option.liftPredicate(Predicate.isError)

const keyFrom = Effect.fnUntraced(function* (secret: Redacted.Redacted) {
  const raw = yield* Effect.mapError(
    Effect.fromResult(Base64.decode(Redacted.value(secret))),
    failed("read TETHER_SECRET_KEY")
  )

  if (raw.length !== 32)
    return yield* new IntegrationsError({
      action: "read TETHER_SECRET_KEY",
      detail: `it must be 32 bytes in base64, and it is ${raw.length}`
    })

  return yield* Effect.tryPromise({
    try: () => crypto.subtle.importKey("raw", Uint8Array.from(raw), "AES-GCM", false, ["encrypt", "decrypt"]),
    catch: (cause) => cipherFailed("load TETHER_SECRET_KEY")(thrownError(cause))
  })
})

const unset = (action: string) =>
  new IntegrationsError({
    action,
    detail: "TETHER_SECRET_KEY is not set; use a reference (env: or openbao:) or set the key"
  })

export class SecretKey extends Context.Service<
  SecretKey,
  {
    seal(value: Redacted.Redacted): Effect.Effect<string, IntegrationsError>
    open(sealed: string): Effect.Effect<Redacted.Redacted, IntegrationsError>
  }
>()("tether/server/SecretKey") {
  static readonly layer = (secret: Redacted.Redacted) =>
    Layer.effect(
      SecretKey,
      Effect.gen(function* () {
        const key = yield* keyFrom(secret)

        const seal = Effect.fn("SecretKey.seal")(function* (value: Redacted.Redacted) {
          const iv = crypto.getRandomValues(new Uint8Array(ivBytes))

          const cipher = yield* Effect.tryPromise({
            try: () => crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(Redacted.value(value))),
            catch: (cause) => cipherFailed("seal a credential")(thrownError(cause))
          })

          return `${prefix}${Base64.encode(Uint8Array.from([...iv, ...new Uint8Array(cipher)]))}`
        })

        const open = Effect.fn("SecretKey.open")(function* (sealed: string) {
          if (!String.startsWith(prefix)(sealed))
            return yield* new IntegrationsError({ action: "open a credential", detail: "it was not sealed by tether" })

          const bytes = yield* Effect.mapError(
            Effect.fromResult(Base64.decode(String.slice(prefix.length)(sealed))),
            failed("open a credential")
          )

          const plain = yield* Effect.tryPromise({
            try: () =>
              crypto.subtle.decrypt(
                { name: "AES-GCM", iv: Uint8Array.from(bytes.subarray(0, ivBytes)) },
                key,
                Uint8Array.from(bytes.subarray(ivBytes))
              ),
            catch: (cause) => cipherFailed("open a credential (wrong TETHER_SECRET_KEY?)")(thrownError(cause))
          })

          return Redacted.make(decoder.decode(plain))
        })

        return SecretKey.of({ seal, open })
      })
    )

  static readonly missing = Layer.succeed(
    SecretKey,
    SecretKey.of({
      seal: () => Effect.fail(unset("seal a credential")),
      open: () => Effect.fail(unset("open a credential"))
    })
  )
}
