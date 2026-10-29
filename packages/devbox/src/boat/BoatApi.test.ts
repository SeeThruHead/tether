import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Layer, Option, Redacted, Ref } from "effect"
import { BoatApi, BoatConfig } from "./BoatApi.ts"
import { BoatSim, simulatedBoat } from "./BoatSimulator.fixtures.ts"

const withEnv = (env: Record<string, string>) => ConfigProvider.layer(ConfigProvider.fromEnv({ env }))

describe("BoatConfig", () => {
  it.effect("reads the API key and defaults to boat's public API", () =>
    Effect.gen(function* () {
      const config = yield* BoatConfig

      assert.strictEqual(Redacted.value(config.apiKey), "bk_test")
      assert.strictEqual(config.baseUrl, "https://boat.dev/api/v1")
    }).pipe(Effect.provide(BoatConfig.layer.pipe(Layer.provide(withEnv({ BOAT_API_KEY: "bk_test" })))))
  )

  it.effect("takes another API base when one is set", () =>
    Effect.gen(function* () {
      const config = yield* BoatConfig

      assert.strictEqual(config.baseUrl, "https://boat.example/api/v1")
    }).pipe(
      Effect.provide(
        BoatConfig.layer.pipe(
          Layer.provide(withEnv({ BOAT_API_KEY: "bk_test", BOAT_API_BASE: "https://boat.example/api/v1" }))
        )
      )
    )
  )

  it.effect("refuses to start without an API key and says which variable to set", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Layer.build(BoatConfig.layer.pipe(Layer.provide(withEnv({})))))

      assert.strictEqual(error._tag, "BoatNotConfigured")
      assert.include(error.message, "set BOAT_API_KEY")
    })
  )
})

describe("BoatApi", () => {
  it.effect("a refused request carries boat's status, code and message", () =>
    Effect.gen(function* () {
      const api = yield* BoatApi
      const error = yield* Effect.flip(api.get("bx_missing1"))

      assert.strictEqual(error.status, 404)
      assert.strictEqual(error.code, "not_found")
      assert.include(error.message, "boat 404 not_found: no sandbox bx_missing1")
    }).pipe(Effect.provide(BoatApi.layerNoDeps.pipe(Layer.provideMerge(simulatedBoat))))
  )

  it.effect("a transport failure has no status", () =>
    Effect.gen(function* () {
      const sim = yield* BoatSim
      yield* Ref.update(sim, (state) => ({ ...state, reachable: false, rawFailure: Option.none() }))
      const api = yield* BoatApi
      const error = yield* Effect.flip(api.command("bx_anything", { command: "true", timeoutSeconds: 5 }))

      assert.strictEqual(error.status, null)
      assert.include(error.message, "boat request unreachable")
    }).pipe(Effect.provide(BoatApi.layerNoDeps.pipe(Layer.provideMerge(simulatedBoat))))
  )
})
