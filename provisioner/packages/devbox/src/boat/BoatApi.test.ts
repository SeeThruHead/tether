import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path, Redacted, Ref } from "effect"
import { BoatApi, BoatConfig } from "./BoatApi.ts"
import { BoatSim, simulatedBoat } from "./BoatSimulator.fixtures.ts"

const configFrom = Effect.fnUntraced(function* (env: Record<string, string>) {
  return yield* Effect.provide(
    Effect.service(BoatConfig),
    BoatConfig.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))))
  )
})

const tempHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem

  return yield* fs.makeTempDirectoryScoped()
})

const saveKey = Effect.fnUntraced(function* (home: string, text: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(path.join(home, ".config", "boat"), { recursive: true })
  yield* fs.writeFileString(path.join(home, ".config", "boat", "api-key"), text)
})

describe("BoatConfig", () => {
  it.effect("takes the key from BOAT_API_KEY first and defaults to boat's public API", () =>
    Effect.gen(function* () {
      const home = yield* tempHome
      yield* saveKey(home, "from-file\n")
      const config = yield* configFrom({ BOAT_API_KEY: "from-env", HOME: home })

      assert.strictEqual(Redacted.value(config.apiKey), "from-env")
      assert.strictEqual(config.baseUrl, "https://boat.dev/api/v1")
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("otherwise reads ~/.config/boat/api-key, trimmed", () =>
    Effect.gen(function* () {
      const home = yield* tempHome
      yield* saveKey(home, "  from-file\n")
      const config = yield* configFrom({ HOME: home })

      assert.strictEqual(Redacted.value(config.apiKey), "from-file")
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("reads the file named by BOAT_API_KEY_FILE instead of the default", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* tempHome
      const file = path.join(dir, "boat-key")
      yield* fs.writeFileString(file, "elsewhere")
      const config = yield* configFrom({ BOAT_API_KEY_FILE: file })

      assert.strictEqual(Redacted.value(config.apiKey), "elsewhere")
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("takes another API base when one is set", () =>
    Effect.gen(function* () {
      const config = yield* configFrom({ BOAT_API_KEY: "k", BOAT_API_BASE: "https://boat.example/api/v1" })

      assert.strictEqual(config.baseUrl, "https://boat.example/api/v1")
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("names the missing or empty key file and both ways to give a key", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path
      const missingHome = yield* tempHome
      const emptyHome = yield* tempHome
      yield* saveKey(emptyHome, "\n")

      const missing = yield* Effect.flip(configFrom({ HOME: missingHome }))
      const empty = yield* Effect.flip(configFrom({ HOME: emptyHome }))
      const homeless = yield* Effect.flip(configFrom({}))

      assert.include(missing.message, `cannot read ${path.join(missingHome, ".config", "boat", "api-key")}`)
      assert.include(empty.message, "is empty")
      assert.include(homeless.message, "HOME is not set")
      assert.include(missing.message, "set BOAT_API_KEY or save the key in ~/.config/boat/api-key")
    }).pipe(Effect.provide(BunServices.layer))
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
