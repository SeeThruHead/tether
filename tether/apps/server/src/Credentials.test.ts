import { describe, expect, it } from "@effect/vitest"
import { Effect, Redacted } from "effect"
import { Credentials, SecretName } from "./Credentials.ts"

describe("Credentials", () => {
  it.effect("gives the value of a named secret and says when there is no such secret", () =>
    Effect.gen(function* () {
      const store = yield* Effect.provide(
        Credentials,
        Credentials.fromRecord({ [SecretName.make("gitea")]: Redacted.make("Basic x") })
      )

      const found = yield* store.resolve(SecretName.make("gitea"))
      const missing = yield* Effect.flip(store.resolve(SecretName.make("github")))

      expect(Redacted.value(found)).toBe("Basic x")
      expect(missing.message).toBe("could not find the secret github: no secret has that name")
    })
  )
})
