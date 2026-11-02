import { BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { defaultEgress, EgressProxy, makeDockerRuntime, Sandbox } from "@tether/sandbox"
import { Ward } from "@tether/ward"
import { Config, Console, Effect, Layer, Redacted } from "effect"
import { CliError, Command } from "effect/cli"
import { Base64 } from "effect/encoding"
import { FetchHttpClient } from "effect/http"
import { type DemoInput, makeDemo, run, spec } from "../src/app/Demo.ts"
import { standard } from "../src/policies.ts"

const credentials = (token: Redacted.Redacted) => [
  { hosts: ["api.github.com"], authorization: Redacted.make(`token ${Redacted.value(token)}`) },
  {
    hosts: ["github.com"],
    authorization: Redacted.make(`Basic ${Base64.encode(`x-access-token:${Redacted.value(token)}`)}`)
  }
]

const wardLayer = (port: number) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const home = yield* Config.String("HOME")

      return Ward.layer({
        port,
        advertise: defaultEgress.gate,
        directory: `${home}/.local/state/tether/ward`
      })
    })
  ).pipe(Layer.provide(FetchHttpClient.layer))

const boxes = (input: DemoInput) =>
  Layer.unwrap(
    Effect.map(Config.Redacted("GITHUB_TOKEN"), (token) =>
      Sandbox.layer({
        name: input.name,
        spec,
        policy: standard,
        context: run,
        credentials: credentials(token),
        fresh: input.fresh
      })
    )
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        EgressProxy.ward,
        makeDockerRuntime("docker", { ...defaultEgress, ward: { host: "host.docker.internal", port: input.port } })
      )
    ),
    Layer.provideMerge(wardLayer(input.port))
  )

const report = (error: { readonly message: string }) =>
  CliError.isCliError(error) ? Effect.void : Console.error(error.message)

BunRuntime.runMain(
  Command.run(makeDemo(boxes), { version: "0.0.0" }).pipe(
    Effect.tapError(report),
    Effect.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layer))
  ),
  { disableErrorReporting: true }
)
