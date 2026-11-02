import { BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { BoatApi, BoatDevbox } from "@tether/devbox"
import { Console, Effect, Layer } from "effect"
import { CliError, Command } from "effect/cli"
import { makeTether, version } from "../src/app/Cli.ts"
import { Ssh } from "../src/features/ssh/Ssh.ts"

const services = Layer.mergeAll(BoatDevbox.pipe(Layer.provide(BoatApi.layer)), Ssh.layer)

const report = (error: { readonly message: string }) =>
  CliError.isCliError(error) ? Effect.void : Console.error(error.message)

BunRuntime.runMain(
  Command.run(makeTether(services), { version }).pipe(
    Effect.tapError(report),
    Effect.tapDefect((defect) => Console.error(defect)),
    Effect.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layerSecureRandom))
  ),
  { disableErrorReporting: true }
)
