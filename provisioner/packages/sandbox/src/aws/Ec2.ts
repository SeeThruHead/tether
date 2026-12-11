import {
  AuthorizeSecurityGroupEgressCommand,
  AuthorizeSecurityGroupIngressCommand,
  CreateImageCommand,
  CreateSecurityGroupCommand,
  CreateTagsCommand,
  DeregisterImageCommand,
  DescribeImagesCommand,
  DescribeInstancesCommand,
  DescribeKeyPairsCommand,
  DescribeSecurityGroupsCommand,
  EC2Client,
  type Filter,
  ImportKeyPairCommand,
  type Instance as Ec2Instance,
  type InstanceMarketOptionsRequest,
  type _InstanceType,
  type IpPermission,
  ModifyInstanceAttributeCommand,
  RevokeSecurityGroupEgressCommand,
  RunInstancesCommand,
  StartInstancesCommand,
  StopInstancesCommand,
  TerminateInstancesCommand
} from "@aws-sdk/client-ec2"
import {
  Array,
  Context,
  type Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Record,
  Redacted,
  Schedule,
  String
} from "effect"
import { cli } from "../docker/DockerRuntime.ts"
import { type ExecResult, SandboxError } from "../Runtime.ts"
import { sshOptions } from "../Shell.ts"

export type Size = { readonly cpus: number; readonly memoryGiB: number }

export type AwsConfig = {
  readonly region: string
  readonly endpoint: Option.Option<string>
  readonly credentials: Option.Option<{ readonly accessKeyId: string; readonly secretAccessKey: Redacted.Redacted }>
  readonly vpc: string
  readonly subnet: string
  readonly source: string
  readonly base: { readonly image: string; readonly user: string }
  readonly ward: { readonly host: string; readonly port: number }
  readonly address: "private" | "public"
  readonly spot: boolean
  readonly size: Size
  readonly keyName: string
  readonly ssh: { readonly binary: string; readonly scp: string; readonly key: string; readonly publicKey: string }
  readonly wait: { readonly tries: number; readonly every: Duration.Input }
}

export type Instance = {
  readonly id: string
  readonly state: string
  readonly type: string
  readonly address: Option.Option<string>
  readonly tags: Readonly<Record<string, string>>
}

export type Image = { readonly id: string; readonly state: string }

export type Groups = { readonly box: string; readonly sealed: string; readonly build: string }

export type Power = "start" | "stop" | "terminate"

const sizes: ReadonlyArray<{ readonly type: _InstanceType } & Size> = [
  { type: "t3.micro", cpus: 2, memoryGiB: 1 },
  { type: "t3.small", cpus: 2, memoryGiB: 2 },
  { type: "t3.medium", cpus: 2, memoryGiB: 4 },
  { type: "t3.large", cpus: 2, memoryGiB: 8 },
  { type: "t3.xlarge", cpus: 4, memoryGiB: 16 },
  { type: "t3.2xlarge", cpus: 8, memoryGiB: 32 },
  { type: "m7i.4xlarge", cpus: 16, memoryGiB: 64 },
  { type: "m7i.8xlarge", cpus: 32, memoryGiB: 128 },
  { type: "m7i.16xlarge", cpus: 64, memoryGiB: 256 }
]

const fits = (wanted: Size) => (size: Size) => size.cpus >= wanted.cpus && size.memoryGiB >= wanted.memoryGiB

export const instanceType = (wanted: Size): _InstanceType =>
  Option.getOrElse(
    Option.map(Array.findFirst(sizes, fits(wanted)), (size) => size.type),
    () => "m7i.16xlarge"
  )

export const live: ReadonlyArray<string> = ["pending", "running", "stopping", "stopped"]

const tagsOf = (found: Ec2Instance): Readonly<Record<string, string>> =>
  Record.fromEntries(Array.map(found.Tags ?? [], (tag) => [tag.Key ?? "", tag.Value ?? ""]))

export const instanceOf =
  (address: AwsConfig["address"]) =>
  (found: Ec2Instance): Instance => ({
    id: found.InstanceId ?? "",
    state: found.State?.Name ?? "unknown",
    type: found.InstanceType ?? "unknown",
    address: Option.fromNullishOr(address === "public" ? found.PublicIpAddress : found.PrivateIpAddress),
    tags: tagsOf(found)
  })

const thrownError = Option.liftPredicate(Predicate.isError)

const messageOf = (thrown: Option.Option<Error>): string =>
  Option.match(thrown, { onNone: () => "it failed without saying why", onSome: (error) => error.message })

const nameOf = (thrown: Option.Option<Error>): string =>
  Option.match(thrown, { onNone: () => "", onSome: (error) => error.name })

type Refusal = { readonly code: string; readonly detail: string }

const call = <A>(action: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new SandboxError({ action: `${action} on EC2`, detail: messageOf(thrownError(cause)) })
  })

const attempt = <A>(codes: ReadonlyArray<string>, action: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause): Refusal => ({ code: nameOf(thrownError(cause)), detail: messageOf(thrownError(cause)) })
  }).pipe(
    Effect.asSome,
    Effect.catch((refusal) =>
      Array.contains(codes, refusal.code)
        ? Effect.succeedNone
        : Effect.fail(new SandboxError({ action: `${action} on EC2`, detail: refusal.detail }))
    )
  )

const tolerating = <A>(codes: ReadonlyArray<string>, action: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.asVoid(attempt(codes, action, run))

const peer = (source: string): Pick<IpPermission, "IpRanges" | "UserIdGroupPairs"> =>
  String.startsWith("sg-")(source) ? { UserIdGroupPairs: [{ GroupId: source }] } : { IpRanges: [{ CidrIp: source }] }

const tcp = (port: number, source: string): IpPermission => ({
  IpProtocol: "tcp",
  FromPort: port,
  ToPort: port,
  ...peer(source)
})

const anywhere: IpPermission = { IpProtocol: "-1", IpRanges: [{ CidrIp: "0.0.0.0/0" }] }

const tagged = (tags: Readonly<Record<string, string>>) =>
  Array.map(Record.toEntries(tags), ([Key, Value]) => ({ Key, Value }))

const spotMarket: InstanceMarketOptionsRequest = {
  MarketType: "spot",
  SpotOptions: { SpotInstanceType: "persistent", InstanceInterruptionBehavior: "stop" }
}

const notAvailable = (tag: string, found: Option.Option<Image>) =>
  new SandboxError({
    action: `wait for the image ${tag}`,
    detail: Option.match(found, { onNone: () => "it is gone", onSome: (one) => `it is ${one.state}` })
  })

export class Ec2Sdk extends Context.Service<Ec2Sdk, { readonly client: EC2Client }>()("tether/sandbox/Ec2Sdk") {
  static readonly layer = (config: AwsConfig) =>
    Layer.sync(Ec2Sdk, () =>
      Ec2Sdk.of({
        client: new EC2Client({
          region: config.region,
          ...Option.match(config.endpoint, { onNone: () => ({}), onSome: (endpoint) => ({ endpoint }) }),
          ...Option.match(config.credentials, {
            onNone: () => ({}),
            onSome: (keys) => ({
              credentials: { accessKeyId: keys.accessKeyId, secretAccessKey: Redacted.value(keys.secretAccessKey) }
            })
          })
        })
      })
    )
}

export class Ec2 extends Context.Service<
  Ec2,
  {
    readonly config: AwsConfig
    readonly groups: Groups
    readonly patience: { readonly schedule: Schedule.Schedule<number>; readonly times: number }
    instances(name: string): Effect.Effect<ReadonlyArray<Instance>, SandboxError>
    instance(id: string): Effect.Effect<Instance, SandboxError>
    launch(options: {
      readonly image: string
      readonly type: _InstanceType
      readonly group: string
      readonly tags: Readonly<Record<string, string>>
    }): Effect.Effect<Instance, SandboxError>
    power(id: string, power: Power): Effect.Effect<void, SandboxError>
    settle(id: string, state: string): Effect.Effect<Instance, SandboxError>
    retag(id: string, tags: Readonly<Record<string, string>>): Effect.Effect<void, SandboxError>
    regroup(id: string, group: string): Effect.Effect<void, SandboxError>
    resize(id: string, type: string): Effect.Effect<void, SandboxError>
    image(tag: string): Effect.Effect<Option.Option<Image>, SandboxError>
    capture(id: string, tag: string): Effect.Effect<string, SandboxError>
    discard(image: string): Effect.Effect<void, SandboxError>
    ssh(
      address: string,
      user: string,
      remote: string,
      stdin: Option.Option<string>
    ): Effect.Effect<ExecResult, SandboxError>
    ready(address: string, user: string): Effect.Effect<void, SandboxError>
    sshArgs(address: string, user: string): ReadonlyArray<string>
    copy(from: string, address: string, to: string): Effect.Effect<ExecResult, SandboxError>
  }
>()("tether/sandbox/Ec2") {
  static readonly layerWith = (config: AwsConfig) =>
    Layer.effect(
      Ec2,
      Effect.gen(function* () {
        const { client } = yield* Ec2Sdk
        const ssh = yield* cli(config.ssh.binary)
        const scp = yield* cli(config.ssh.scp)
        const patience = { schedule: Schedule.spaced(config.wait.every), times: config.wait.tries }
        const toInstance = instanceOf(config.address)

        const describe = (filters: ReadonlyArray<Filter>, ids: ReadonlyArray<string>) =>
          call("describe instances", (signal) =>
            client.send(
              new DescribeInstancesCommand({
                Filters: [...filters],
                ...(Array.isReadonlyArrayNonEmpty(ids) ? { InstanceIds: [...ids] } : {})
              }),
              { abortSignal: signal }
            )
          ).pipe(
            Effect.map((found) =>
              Array.map(
                Array.flatMap(found.Reservations ?? [], (reservation) => reservation.Instances ?? []),
                toInstance
              )
            )
          )

        const instances = (name: string) =>
          describe(
            [
              { Name: "tag:Name", Values: [name] },
              { Name: "tag:owner", Values: ["tether"] },
              { Name: "instance-state-name", Values: [...live] }
            ],
            []
          )

        const instance = (id: string) =>
          Effect.flatMap(describe([], [id]), (found) =>
            Effect.fromOption(Array.head(found)).pipe(
              Effect.mapError(
                () => new SandboxError({ action: `find instance ${id}`, detail: "EC2 has no such instance" })
              )
            )
          )

        const createGroup = (name: string) =>
          call(`create security group ${name}`, (signal) =>
            client.send(
              new CreateSecurityGroupCommand({
                GroupName: name,
                Description: `tether boxes: ${name}`,
                VpcId: config.vpc,
                TagSpecifications: [{ ResourceType: "security-group", Tags: tagged({ owner: "tether" }) }]
              }),
              { abortSignal: signal }
            )
          ).pipe(Effect.map((created) => created.GroupId ?? ""))

        const closeEgress = (id: string, name: string, rules: ReadonlyArray<IpPermission>) =>
          Effect.andThen(
            tolerating(["InvalidPermission.NotFound"], `close ${name}`, (signal) =>
              client.send(new RevokeSecurityGroupEgressCommand({ GroupId: id, IpPermissions: [anywhere] }), {
                abortSignal: signal
              })
            ),
            Array.isReadonlyArrayNonEmpty(rules)
              ? tolerating(["InvalidPermission.Duplicate"], `let ${name} out`, (signal) =>
                  client.send(new AuthorizeSecurityGroupEgressCommand({ GroupId: id, IpPermissions: [...rules] }), {
                    abortSignal: signal
                  })
                )
              : Effect.void
          )

        const group = Effect.fnUntraced(function* (name: string, egress: Option.Option<ReadonlyArray<IpPermission>>) {
          const found = yield* call("find security group", (signal) =>
            client.send(
              new DescribeSecurityGroupsCommand({
                Filters: [
                  { Name: "group-name", Values: [name] },
                  { Name: "vpc-id", Values: [config.vpc] }
                ]
              }),
              { abortSignal: signal }
            )
          )

          const existing = Option.flatMap(Array.head(found.SecurityGroups ?? []), (one) =>
            Option.fromNullishOr(one.GroupId)
          )

          const id = yield* Option.match(existing, { onSome: Effect.succeed, onNone: () => createGroup(name) })
          yield* tolerating(["InvalidPermission.Duplicate"], `let ${name} in`, (signal) =>
            client.send(
              new AuthorizeSecurityGroupIngressCommand({ GroupId: id, IpPermissions: [tcp(22, config.source)] }),
              { abortSignal: signal }
            )
          )
          yield* Option.match(egress, { onNone: () => Effect.void, onSome: (rules) => closeEgress(id, name, rules) })

          return id
        })

        const keyPair = Effect.gen(function* () {
          const found = yield* attempt(["InvalidKeyPair.NotFound"], "find the box key", (signal) =>
            client.send(new DescribeKeyPairsCommand({ KeyNames: [config.keyName] }), { abortSignal: signal })
          )

          if (Option.isSome(found)) return
          yield* call("import the box key", (signal) =>
            client.send(
              new ImportKeyPairCommand({
                KeyName: config.keyName,
                PublicKeyMaterial: new TextEncoder().encode(config.ssh.publicKey)
              }),
              { abortSignal: signal }
            )
          )
        })

        yield* keyPair

        const groups = {
          box: yield* group("tether-box", Option.some([tcp(config.ward.port, `${config.ward.host}/32`)])),
          sealed: yield* group("tether-sealed", Option.some([])),
          build: yield* group("tether-build", Option.none())
        }

        const launch = Effect.fnUntraced(function* (options: {
          readonly image: string
          readonly type: _InstanceType
          readonly group: string
          readonly tags: Readonly<Record<string, string>>
        }) {
          const ran = yield* call("launch an instance", (signal) =>
            client.send(
              new RunInstancesCommand({
                ImageId: options.image,
                InstanceType: options.type,
                MinCount: 1,
                MaxCount: 1,
                KeyName: config.keyName,
                SubnetId: config.subnet,
                SecurityGroupIds: [options.group],
                ...(config.spot ? { InstanceMarketOptions: spotMarket } : {}),
                TagSpecifications: [
                  { ResourceType: "instance", Tags: tagged({ ...options.tags, owner: "tether" }) },
                  { ResourceType: "volume", Tags: tagged({ owner: "tether" }) }
                ]
              }),
              { abortSignal: signal }
            )
          )

          return yield* Effect.fromOption(Array.head(Array.map(ran.Instances ?? [], toInstance))).pipe(
            Effect.mapError(() => new SandboxError({ action: "launch an instance", detail: "EC2 started nothing" }))
          )
        })

        const power = (id: string, chosen: Power) => {
          const commands = {
            start: call(`start ${id}`, (signal) =>
              client.send(new StartInstancesCommand({ InstanceIds: [id] }), { abortSignal: signal })
            ),
            stop: call(`stop ${id}`, (signal) =>
              client.send(new StopInstancesCommand({ InstanceIds: [id] }), { abortSignal: signal })
            ),
            terminate: call(`terminate ${id}`, (signal) =>
              client.send(new TerminateInstancesCommand({ InstanceIds: [id] }), { abortSignal: signal })
            )
          }

          return Effect.asVoid(commands[chosen])
        }

        const settle = (id: string, state: string) =>
          instance(id).pipe(
            Effect.filterOrFail(
              (found) => found.state === state,
              (found) => new SandboxError({ action: `wait for ${id} to be ${state}`, detail: `it is ${found.state}` })
            ),
            Effect.retry(patience)
          )

        const retag = (id: string, tags: Readonly<Record<string, string>>) =>
          call(`tag ${id}`, (signal) =>
            client.send(new CreateTagsCommand({ Resources: [id], Tags: tagged(tags) }), { abortSignal: signal })
          ).pipe(Effect.asVoid)

        const regroup = (id: string, chosen: string) =>
          call(`move ${id} to ${chosen}`, (signal) =>
            client.send(new ModifyInstanceAttributeCommand({ InstanceId: id, Groups: [chosen] }), {
              abortSignal: signal
            })
          ).pipe(Effect.asVoid)

        const resize = (id: string, type: string) =>
          call(`make ${id} a ${type}`, (signal) =>
            client.send(new ModifyInstanceAttributeCommand({ InstanceId: id, InstanceType: { Value: type } }), {
              abortSignal: signal
            })
          ).pipe(Effect.asVoid)

        const image = (tag: string) =>
          call(`find the image ${tag}`, (signal) =>
            client.send(
              new DescribeImagesCommand({ Owners: ["self"], Filters: [{ Name: "tag:tether-image", Values: [tag] }] }),
              { abortSignal: signal }
            )
          ).pipe(
            Effect.map((found) =>
              Array.head(
                Array.map(found.Images ?? [], (one) => ({ id: one.ImageId ?? "", state: one.State ?? "unknown" }))
              )
            )
          )

        const available = (tag: string) =>
          image(tag).pipe(
            Effect.flatMap((found) =>
              Effect.fromOption(Option.filter(found, (one) => one.state === "available")).pipe(
                Effect.mapBoth({ onFailure: () => notAvailable(tag, found), onSuccess: (one) => one.id })
              )
            ),
            Effect.retry(patience)
          )

        const capture = Effect.fnUntraced(function* (id: string, tag: string) {
          yield* call(`save ${id} as an image`, (signal) =>
            client.send(
              new CreateImageCommand({
                InstanceId: id,
                Name: String.replaceAll(":", "-")(tag),
                TagSpecifications: [
                  { ResourceType: "image", Tags: tagged({ "tether-image": tag, owner: "tether" }) },
                  { ResourceType: "snapshot", Tags: tagged({ "tether-image": tag, owner: "tether" }) }
                ]
              }),
              { abortSignal: signal }
            )
          )

          return yield* available(tag)
        })

        const discard = (chosen: string) =>
          call(`remove the image ${chosen}`, (signal) =>
            client.send(new DeregisterImageCommand({ ImageId: chosen }), { abortSignal: signal })
          ).pipe(Effect.asVoid)

        const sshArgs = (host: string, user: string) => [
          config.ssh.binary,
          ...sshOptions(config.ssh.key),
          `${user}@${host}`
        ]

        const run = (host: string, user: string, remote: string, stdin: Option.Option<string>) =>
          ssh([...Array.drop(sshArgs(host, user), 1), remote], stdin)

        const ready = (host: string, user: string) =>
          run(host, user, "true", Option.none()).pipe(
            Effect.flatMap((result) =>
              result.exitCode === 0
                ? Effect.void
                : Effect.fail(new SandboxError({ action: `reach ${host} over SSH`, detail: result.stderr }))
            ),
            Effect.retry(patience)
          )

        return Ec2.of({
          config,
          groups,
          patience,
          instances,
          instance,
          launch,
          power,
          settle,
          retag,
          regroup,
          resize,
          image,
          capture,
          discard,
          ssh: run,
          ready,
          sshArgs,
          copy: (from, host, to) => scp([...sshOptions(config.ssh.key), from, `root@${host}:${to}`], Option.none())
        })
      })
    )

  static readonly layer = (config: AwsConfig) => Ec2.layerWith(config).pipe(Layer.provide(Ec2Sdk.layer(config)))
}
