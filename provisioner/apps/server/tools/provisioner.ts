import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { AttachSocket, BoxesHandlers, makeAwsProvisioner, makeDockerProvisioner, makePveProvisioner } from "@tether/box"
import { Boxes } from "@tether/provisioner-client"
import { SandboxError, defaultEgress } from "@tether/sandbox"
import { Config, Effect, FileSystem, Layer, Option, String } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { RpcSerialization, RpcServer } from "effect/rpc"

const settings = Config.all({
  home: Config.String("HOME"),
  port: Config.Number("TETHER_PROVISIONER_PORT").pipe(Config.withDefault(7710)),
  runtime: Config.Literals(["docker", "pve", "aws"], "TETHER_PROVISIONER").pipe(Config.withDefault("docker")),
  wardHost: Config.String("TETHER_WARD_HOST").pipe(Config.withDefault("host.docker.internal")),
  wardPort: Config.Number("TETHER_WARD_PORT").pipe(Config.withDefault(7701)),
  gate: Config.String("TETHER_WARD_GATE").pipe(Config.withDefault(defaultEgress.gate)),
  boxCpus: Config.Number("TETHER_BOX_CPUS").pipe(Config.withDefault(4)),
  boxMemoryGiB: Config.Number("TETHER_BOX_MEMORY_GIB").pipe(Config.withDefault(8)),
  pveApi: Config.String("TETHER_PVE_API").pipe(Config.withDefault("https://192.168.0.27:8006/api2/json")),
  pveNode: Config.String("TETHER_PVE_NODE").pipe(Config.withDefault("pve1")),
  pveTokenId: Config.String("TETHER_PVE_TOKEN_ID").pipe(Config.withDefault("tether@pve!tether")),
  pveToken: Config.option(Config.Redacted("TETHER_PVE_TOKEN")),
  pveBase: Config.Number("TETHER_PVE_BASE").pipe(Config.withDefault(9000)),
  pveSource: Config.String("TETHER_PVE_SOURCE").pipe(Config.withDefault("192.168.0.29")),
  awsRegion: Config.String("AWS_REGION").pipe(Config.withDefault("us-east-1")),
  awsEndpoint: Config.option(Config.String("TETHER_AWS_ENDPOINT")),
  awsVpc: Config.String("TETHER_AWS_VPC").pipe(Config.withDefault("")),
  awsSubnet: Config.String("TETHER_AWS_SUBNET").pipe(Config.withDefault("")),
  awsSource: Config.String("TETHER_AWS_SOURCE").pipe(Config.withDefault("")),
  awsBaseImage: Config.String("TETHER_AWS_BASE_IMAGE").pipe(Config.withDefault("")),
  awsBaseUser: Config.String("TETHER_AWS_BASE_USER").pipe(Config.withDefault("admin")),
  awsAddress: Config.Literals(["private", "public"], "TETHER_AWS_ADDRESS").pipe(Config.withDefault("private")),
  awsSpot: Config.Boolean("TETHER_AWS_SPOT").pipe(Config.withDefault(false))
})

type Settings = Config.Success<typeof settings>

const boxKey = Effect.fnUntraced(function* (config: Settings) {
  const fs = yield* FileSystem.FileSystem
  const directory = `${config.home}/.config/tether`
  const publicKey = yield* fs.readFileString(`${directory}/box-key.pub`)

  return { binary: "ssh", scp: "scp", key: `${directory}/box-key`, publicKey: String.trim(publicKey) }
})

const pve = Effect.fnUntraced(function* (config: Settings) {
  const fs = yield* FileSystem.FileSystem

  const token = yield* Effect.fromOption(config.pveToken).pipe(
    Effect.mapError(() => new SandboxError({ action: "start Proxmox boxes", detail: "TETHER_PVE_TOKEN is not set" }))
  )

  return makePveProvisioner({
    api: config.pveApi,
    node: config.pveNode,
    tokenId: config.pveTokenId,
    token,
    ca: yield* fs.readFileString(`${config.home}/.config/tether/pve-ca.pem`),
    pool: "tether",
    base: config.pveBase,
    ward: { host: config.wardHost, port: config.wardPort },
    source: config.pveSource,
    ssh: yield* boxKey(config),
    wait: { tries: 90, every: "2 seconds" }
  })
})

const aws = Effect.fnUntraced(function* (config: Settings) {
  return makeAwsProvisioner({
    region: config.awsRegion,
    endpoint: config.awsEndpoint,
    credentials: Option.none(),
    vpc: config.awsVpc,
    subnet: config.awsSubnet,
    source: config.awsSource,
    base: { image: config.awsBaseImage, user: config.awsBaseUser },
    ward: { host: config.wardHost, port: config.wardPort },
    address: config.awsAddress,
    spot: config.awsSpot,
    size: { cpus: config.boxCpus, memoryGiB: config.boxMemoryGiB },
    keyName: "tether-box",
    ssh: yield* boxKey(config),
    wait: { tries: 150, every: "2 seconds" }
  })
})

const runtimeFor = (config: Settings) => {
  if (config.runtime === "pve") return pve(config)

  if (config.runtime === "aws") return aws(config)

  return Effect.succeed(
    makeDockerProvisioner("docker", {
      ...defaultEgress,
      gate: config.gate,
      ward: { host: config.wardHost, port: config.wardPort }
    })
  )
}

const main = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* settings
    const provisioner = yield* runtimeFor(config)

    const rpc = RpcServer.layerHttp({ group: Boxes, path: "/rpc", protocol: "http" }).pipe(
      Layer.provide(BoxesHandlers),
      Layer.provide(RpcSerialization.layerNdjson)
    )

    return HttpRouter.serve(Layer.mergeAll(rpc, AttachSocket)).pipe(
      Layer.provide(BunHttpServer.layer({ port: config.port, idleTimeout: 0 })),
      Layer.provide(provisioner),
      Layer.provide(FetchHttpClient.layer)
    )
  })
)

BunRuntime.runMain(Layer.launch(main.pipe(Layer.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layer)))))
