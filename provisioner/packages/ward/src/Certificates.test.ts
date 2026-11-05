import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as Certificates from "./Certificates.ts"

describe("Certificates", () => {
  it.live("keeps the authority it already made", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const first = yield* Certificates.authority(directory)
      const second = yield* Certificates.authority(directory)

      expect(second.cert).toBe(first.cert)
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.live("says which step failed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      yield* Certificates.authority(directory)
      const unwritable = yield* Effect.flip(Certificates.authority("/dev/null/ward"))
      const badName = yield* Effect.flip(Certificates.leaf(directory, "bad", [""]))
      const missing = yield* Effect.flip(Certificates.leaf(`${directory}/missing`, "box", ["a.test"]))

      expect([unwritable.message, badName.message, missing.message]).toEqual([
        "could not create the ward's certificates",
        "could not run openssl x509 the ward's certificates",
        "could not issue the ward's certificates"
      ])
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )
})
