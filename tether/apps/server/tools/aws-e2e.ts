import { CreateDBInstanceCommand, DescribeDBInstancesCommand, RDSClient } from "@aws-sdk/client-rds"
import { CreateBucketCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { CreateSecretCommand, PutSecretValueCommand } from "@aws-sdk/client-secrets-manager"
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import type { CredentialStore } from "@earendil-works/pi-ai"
import { createModels } from "@earendil-works/pi-ai/models"
import { createRegistry, Harness } from "@earendil-works/pi-durable"
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node"
import { BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { Mirror } from "@tether/agent"
import { EgressProxy, makeAwsProvisioner } from "@tether/box"
import { Ec2, Sandbox, SandboxError, SandboxName, Spec, defaultEgress } from "@tether/sandbox"
import { Policy, Ward } from "@tether/ward"
import {
  Array,
  Config,
  ConfigProvider,
  Console,
  Effect,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schedule,
  Schema,
  String,
  pipe
} from "effect"
import { FetchHttpClient } from "effect/http"
import { database, journal } from "../src/JournalRepo.ts"
import { RunsRepo } from "../src/RunsRepo.ts"
import { clientFor, providerFrom } from "../src/Secrets.ts"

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
  wardPort: Config.Number("TETHER_WARD_PORT").pipe(Config.withDefault(7701)),
  address: Config.Literals(["private", "public"], "TETHER_AWS_ADDRESS").pipe(Config.withDefault("private")),
  key: Config.String("TETHER_AWS_SSH_KEY"),
  bucket: Config.String("TETHER_STATE_BUCKET")
})

type Settings = Config.Success<typeof settings>

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

const box = SandboxName.make("tether-aws-e2e")

const conversation = "aws-e2e"

const prompt = "Count the tests in this repo and say whether they pass."

const failed = (action: string) => (cause: unknown) =>
  new SandboxError({ action, detail: Predicate.isError(cause) ? cause.message : "it failed without saying why" })

const noCredentials: CredentialStore = {
  read: () => Promise.resolve(undefined),
  list: () => Promise.resolve([]),
  modify: () => Promise.resolve(undefined),
  delete: () => Promise.resolve()
}

const harnessAt = (directory: string) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        openNodeJsonlStorage(directory, BACKGROUND_CONTEXT, { fsync: true }).then((storage) =>
          Harness.open(
            storage,
            { models: createModels({ credentials: noCredentials }), registry: createRegistry() },
            BACKGROUND_CONTEXT
          )
        ),
      catch: failed(`open Pi's storage in ${directory}`)
    }),
    (harness) =>
      Effect.tryPromise({ try: () => harness.close(BACKGROUND_CONTEXT), catch: failed("close Pi's storage") }).pipe(
        Effect.catch((error) => Effect.logWarning(error.message))
      )
  )

const agent = { model: { provider: "openai", modelId: "gpt-6-luna" }, instructions: "be brief" }

const writeConversation = Effect.fnUntraced(function* (directory: string) {
  const harness = yield* harnessAt(directory)
  yield* Effect.tryPromise({
    try: () =>
      harness
        .root(BACKGROUND_CONTEXT, { agent })
        .then((root) => root.submit({ type: "input", content: prompt, requestId: "e2e-1" }, BACKGROUND_CONTEXT)),
    catch: failed("submit a prompt to Pi")
  })
}, Effect.scoped)

const readConversation = Effect.fnUntraced(function* (directory: string) {
  const harness = yield* harnessAt(directory)

  const inspection = yield* Effect.tryPromise({
    try: () => harness.inspect(BACKGROUND_CONTEXT),
    catch: failed("inspect Pi's conversation")
  })

  const entries = yield* Effect.tryPromise({
    try: () =>
      harness
        .root(BACKGROUND_CONTEXT, { agent })
        .then((root) => root.entries({ order: "ascending" }, 100, undefined, BACKGROUND_CONTEXT)),
    catch: failed("read Pi's conversation")
  })

  const pending = yield* Effect.orDie(encodeJson(inspection))
  const written = yield* Effect.orDie(encodeJson(entries.items))

  return { inspection: pending, entries: written, count: entries.items.length }
}, Effect.scoped)

const s3Of = (config: Settings) =>
  new S3Client({
    region: config.region,
    forcePathStyle: Option.isSome(config.endpoint),
    ...Option.match(config.endpoint, { onNone: () => ({}), onSome: (endpoint) => ({ endpoint }) })
  })

const rdsOf = (config: Settings) =>
  new RDSClient({
    region: config.region,
    ...Option.match(config.endpoint, { onNone: () => ({}), onSome: (endpoint) => ({ endpoint }) })
  })

const journalDatabase = "tether-journal"

const rdsAddress = Effect.fnUntraced(function* (rds: RDSClient) {
  yield* Effect.tryPromise({
    try: () =>
      rds
        .send(
          new CreateDBInstanceCommand({
            DBInstanceIdentifier: journalDatabase,
            Engine: "postgres",
            DBInstanceClass: "db.t4g.micro",
            AllocatedStorage: 20,
            MasterUsername: "tether",
            MasterUserPassword: "tether-e2e-password"
          })
        )
        .catch((cause: unknown) =>
          Predicate.isError(cause) && cause.name === "DBInstanceAlreadyExistsFault" ? undefined : Promise.reject(cause)
        ),
    catch: failed("create the journal database on RDS")
  })

  return yield* Effect.tryPromise({
    try: () => rds.send(new DescribeDBInstancesCommand({ DBInstanceIdentifier: journalDatabase })),
    catch: failed("find the journal database on RDS")
  }).pipe(
    Effect.flatMap((found) => {
      const instance = found.DBInstances?.[0]
      const address = instance?.Endpoint?.Address
      const port = instance?.Endpoint?.Port

      return instance?.DBInstanceStatus === "available" && address !== undefined && port !== undefined
        ? Effect.succeed(`${address}:${port}`)
        : Effect.fail(new SandboxError({ action: "wait for RDS", detail: `it is ${instance?.DBInstanceStatus}` }))
    }),
    Effect.retry({ schedule: Schedule.spaced("2 seconds"), times: 90 })
  )
})

const step = (title: string) => Console.log(`\n## ${title}`)

const check = (what: string, ok: boolean) =>
  ok ? Console.log(`  ok   ${what}`) : Effect.fail(new SandboxError({ action: "pass the e2e", detail: what }))

const run = Effect.fnUntraced(function* (config: Settings) {
  const fs = yield* FileSystem.FileSystem
  const ec2 = yield* Ec2
  const s3 = s3Of(config)
  const mirror = yield* Mirror
  const directory = `${config.home}/.local/state/tether/aws-e2e/agent/${conversation}`

  yield* step("The journal on RDS, its address kept in Secrets Manager")
  const address = yield* rdsAddress(rdsOf(config))
  const secrets = clientFor(config.region, config.endpoint)
  const url = `postgres://tether:tether-e2e-password@${address}/postgres`
  const stored = yield* encodeJson({ TETHER_DATABASE_URL: url })
  yield* Effect.tryPromise({
    try: () =>
      secrets
        .send(new CreateSecretCommand({ Name: "tether/e2e", SecretString: stored }))
        .catch(() => secrets.send(new PutSecretValueCommand({ SecretId: "tether/e2e", SecretString: stored }))),
    catch: failed("store the server's settings in Secrets Manager")
  })
  const provider = yield* providerFrom(secrets, "tether/e2e")
  const fromSecret = yield* Effect.provide(Config.Redacted("TETHER_DATABASE_URL"), ConfigProvider.layer(provider))
  yield* check("the server reads its database from Secrets Manager", Redacted.value(fromSecret) === url)

  const recorded = yield* Effect.gen(function* () {
    const runs = yield* RunsRepo
    yield* runs.start({ id: "aws-e2e", workflow: "e2e", trigger: "aws-e2e", input: {}, traceId: "" })

    return yield* runs.find("aws-e2e")
  }).pipe(
    Effect.provide(Layer.mergeAll(RunsRepo.layer, journal).pipe(Layer.provide(database(fromSecret)))),
    Effect.orDie
  )

  yield* Console.log(
    `  journal at ${address}; run aws-e2e is ${Option.match(recorded, { onNone: () => "missing", onSome: (one) => one.run.status })}`
  )
  yield* check("the journal and the run tables live in RDS Postgres", Option.isSome(recorded))

  yield* step("A box on EC2, admitted to the ward")

  const sandbox = yield* Sandbox.make({
    name: box,
    spec: pipe(Spec.from("debian:13-slim"), Spec.install("curl")),
    policy: Policy.make({ tunnel: ["registry.npmjs.org"] }),
    context: Policy.noContext,
    credentials: [],
    fresh: true
  })

  const [instance] = yield* ec2.instances(box)
  yield* Console.log(`  box ${box} is ${instance?.id} (${instance?.type}), image ${sandbox.image}`)
  yield* check("the box runs as an EC2 instance", instance?.state === "running")

  yield* step("A command in the box, through the ward")
  const allowed = yield* sandbox.exec('curl -sS -o /dev/null -w "%{http_code}" https://registry.npmjs.org/')
  const refused = yield* sandbox.exec("curl -sS https://example.com 2>&1")
  yield* Console.log(`  registry.npmjs.org answered ${allowed.stdout}; example.com: ${String.trim(refused.stdout)}`)
  yield* check("an allowed host is reached through the ward", allowed.stdout === "200")
  yield* check("a host the run does not allow is refused", refused.exitCode !== 0)
  const direct = yield* sandbox.exec("timeout 5 bash -c '</dev/tcp/1.1.1.1/443' && echo open || echo closed")
  yield* check("the box cannot reach the internet around the ward", String.trim(direct.stdout) === "closed")
  yield* sandbox.exec("echo kept-on-disk > /work/marker")

  yield* step("Pi's conversation goes to S3")
  yield* Effect.tryPromise({
    try: () => s3.send(new CreateBucketCommand({ Bucket: config.bucket })).catch(() => undefined),
    catch: failed("create the bucket")
  })
  yield* fs.remove(directory, { recursive: true }).pipe(Effect.ignore)
  yield* writeConversation(directory)
  yield* mirror.save(directory, conversation)

  const listed = yield* Effect.tryPromise({
    try: () => s3.send(new ListObjectsV2Command({ Bucket: config.bucket, Prefix: `agent/${conversation}/` })),
    catch: failed("list the bucket")
  })

  const keys = Array.getSomes(Array.map(listed.Contents ?? [], (object) => Option.fromNullishOr(object.Key)))
  yield* Console.log(`  s3://${config.bucket}: ${Array.join(keys, ", ")}`)
  yield* check("Pi's files are in the bucket", Array.isReadonlyArrayNonEmpty(keys))

  yield* step("The box stops and resumes; the control plane forgets the conversation")
  yield* ec2.power(instance?.id ?? "", "stop")
  yield* ec2.settle(instance?.id ?? "", "stopped")
  yield* fs.remove(directory, { recursive: true })

  const resumed = yield* Sandbox.make({
    name: box,
    spec: pipe(Spec.from("debian:13-slim"), Spec.install("curl")),
    policy: Policy.make({ tunnel: ["registry.npmjs.org"] }),
    context: Policy.noContext,
    credentials: [],
    fresh: false
  })

  const marker = yield* resumed.exec("cat /work/marker")
  yield* check("the resumed box is the same box", resumed.reused.box)
  yield* check("the box kept its disk across the stop", String.trim(marker.stdout) === "kept-on-disk")

  yield* step("Pi's conversation comes back from S3")
  yield* mirror.restore(directory, conversation)
  const restored = yield* readConversation(directory)
  yield* Console.log(`  ${restored.count} entries: ${restored.entries}`)
  yield* check("the restored conversation still holds the prompt", String.includes(prompt)(restored.entries))
  yield* check(
    "its submission is still waiting for a model turn",
    String.includes('"requestId":"e2e-1"')(restored.inspection)
  )

  yield* step("The box is torn down")
  yield* resumed.remove
  const left = yield* ec2.instances(box)
  yield* check("no instance is left for the box", !Array.isReadonlyArrayNonEmpty(left))
  yield* Console.log("\nend to end: passed")
}, Effect.scoped)

const program = Effect.gen(function* () {
  const config = yield* settings
  const fs = yield* FileSystem.FileSystem
  const publicKey = yield* fs.readFileString(`${config.key}.pub`)

  const ward = Ward.layer({
    port: config.wardPort,
    advertise: defaultEgress.gate,
    directory: `${config.home}/.local/state/tether/ward`
  }).pipe(Layer.provide(FetchHttpClient.layer))

  const provisioner = makeAwsProvisioner({
    region: config.region,
    endpoint: config.endpoint,
    credentials: Option.none(),
    vpc: config.vpc,
    subnet: config.subnet,
    source: config.source,
    base: { image: config.image, user: config.user },
    ward: { host: config.ward, port: config.wardPort },
    address: config.address,
    spot: false,
    size: { cpus: 2, memoryGiB: 2 },
    keyName: "tether-box",
    ssh: { binary: "ssh", scp: "scp", key: config.key, publicKey: String.trim(publicKey) },
    wait: { tries: 120, every: "2 seconds" }
  })

  const mirror = Mirror.s3({
    bucket: config.bucket,
    prefix: "agent/",
    region: config.region,
    endpoint: config.endpoint,
    credentials: Option.none()
  })

  return yield* run(config).pipe(
    Effect.provide(Layer.mergeAll(EgressProxy.ward, provisioner, mirror).pipe(Layer.provideMerge(ward)))
  )
})

BunRuntime.runMain(
  program.pipe(
    Effect.tapError((error) => Console.error(`end to end: failed: ${error.message}`)),
    Effect.provide([BunServices.layer, BunCrypto.layer])
  ),
  { disableErrorReporting: true }
)
