import { BunRuntime, BunServices } from "@effect/platform-bun"
import { BoatApi, BoatDevbox } from "@tether/devbox"
import { Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { makeTether, version } from "../src/app/Cli.ts"
import { Ssh } from "../src/features/ssh/Ssh.ts"

const services = Layer.mergeAll(BoatDevbox.pipe(Layer.provide(BoatApi.layer)), Ssh.layer)

BunRuntime.runMain(Command.run(makeTether(services), { version }).pipe(Effect.provide(BunServices.layer)), {
  disableErrorReporting: true
})
