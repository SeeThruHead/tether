import { BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { AwsRuntime, Ec2, EgressProxy, Sandbox, defaultEgress } from "@tether/sandbox"
import { Ward } from "@tether/ward"
import { Config, Console, Effect, FileSystem, Layer, Option, Redacted, String } from "effect"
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

const settings = Config.all({
  home: Config.String("HOME"),
  region: Config.String("AWS_REGION").pipe(Config.withDefault("us-east-1")),
  endpoint: Config.option(Config.String("TETHER_AWS_ENDPOINT")),
  vpc: Config.String("TETHER_AWS_VPC"),
  subnet: Config.String("TETHER_AWS_SUBNET"),
  source: Config.String("TETHER_AWS_SOURCE"),
  image: Config.String("TETHER_AWS_BASE_IMAGE"),
  user: Config.String("TETHER_AWS_BASE_USER").pipe(Config.withDefault("admin")),
  ward: Config.String("TETHER_AWS_WARD"),
  address: Config.Literals(["private", "public"], "TETHER_AWS_ADDRESS").pipe(Config.withDefault("private")),
  key: Config.String("TETHER_AWS_SSH_KEY")
})

const wardLayer = (port: number, home: string) =>
  Ward.layer({ port, advertise: defaultEgress.gate, directory: `${home}/.local/state/tether/ward` }).pipe(
    Layer.provide(FetchHttpClient.layer)
  )

const provisioner = (port: number) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* settings
      const fs = yield* FileSystem.FileSystem
      const publicKey = yield* fs.readFileString(`${config.key}.pub`)

      return Layer.mergeAll(AwsRuntime, wardLayer(port, config.home)).pipe(
        Layer.provideMerge(
          Ec2.layer({
            region: config.region,
            endpoint: config.endpoint,
            credentials: Option.none(),
            vpc: config.vpc,
            subnet: config.subnet,
            source: config.source,
            base: { image: config.image, user: config.user },
            ward: { host: config.ward, port },
            address: config.address,
            spot: false,
            size: { cpus: 2, memoryGiB: 2 },
            keyName: "tether-box",
            ssh: { binary: "ssh", scp: "scp", key: config.key, publicKey: String.trim(publicKey) },
            wait: { tries: 120, every: "2 seconds" }
          })
        )
      )
    })
  )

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
  ).pipe(Layer.provideMerge(EgressProxy.ward), Layer.provideMerge(provisioner(input.port)))

const report = (error: { readonly message: string }) =>
  CliError.isCliError(error) ? Effect.void : Console.error(error.message)

BunRuntime.runMain(
  Command.run(makeDemo(boxes), { version: "0.0.0" }).pipe(
    Effect.tapError(report),
    Effect.provide([BunServices.layer, BunCrypto.layer])
  ),
  { disableErrorReporting: true }
)
