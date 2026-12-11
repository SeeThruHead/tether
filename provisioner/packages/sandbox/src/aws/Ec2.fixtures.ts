import { EC2Client, EC2ServiceException, type ServiceOutputTypes } from "@aws-sdk/client-ec2"
import { Array, Effect, Layer, MutableRef, Option, Predicate, Record, Ref, Schedule, String } from "effect"
import { SandboxError } from "../Runtime.ts"
import { type AwsConfig, Ec2, type Image, type Instance } from "./Ec2.ts"

export const fakeAwsConfig: AwsConfig = {
  region: "us-east-1",
  endpoint: Option.none(),
  credentials: Option.none(),
  vpc: "vpc-1",
  subnet: "subnet-1",
  source: "10.0.0.0/16",
  base: { image: "ami-debian13", user: "admin" },
  ward: { host: "10.0.0.2", port: 7701 },
  address: "private",
  spot: false,
  size: { cpus: 2, memoryGiB: 2 },
  keyName: "tether-box",
  ssh: { binary: "ssh", scp: "scp", key: "/key", publicKey: "ssh-ed25519 AAAA tether" },
  wait: { tries: 3, every: "1 millis" }
}

type Answer = Readonly<Record<string, unknown>>

export type ApiInstance = {
  readonly id: string
  readonly state: string
  readonly type: string
  readonly tags: Readonly<Record<string, string>>
  readonly groups: ReadonlyArray<string>
  readonly market: boolean
}

export type ApiImage = { readonly id: string; readonly state: string; readonly tag: string }

export type ApiGroup = { readonly id: string; readonly name: string; readonly rules: ReadonlyArray<string> }

export type Cloud = {
  readonly instances: ReadonlyArray<ApiInstance>
  readonly images: ReadonlyArray<ApiImage>
  readonly groups: ReadonlyArray<ApiGroup>
  readonly keys: ReadonlyArray<string>
  readonly calls: ReadonlyArray<string>
}

export type FakeApiOptions = {
  readonly broken?: ReadonlyArray<string>
  readonly odd?: ReadonlyArray<string>
  readonly cloud?: Partial<Cloud>
}

const refused = (code: string) =>
  new EC2ServiceException({ name: code, $fault: "client", $metadata: {}, message: `refused: ${code}` })

const field = (input: unknown, name: string): unknown => (Predicate.hasProperty(input, name) ? input[name] : undefined)

const text = (input: unknown, name: string): string => {
  const value = field(input, name)

  return Predicate.isString(value) ? value : ""
}

const list = (input: unknown, name: string): ReadonlyArray<unknown> => {
  const value = field(input, name)

  return Array.isArray(value) ? value : []
}

const strings = (input: unknown, name: string): ReadonlyArray<string> =>
  Array.filter(list(input, name), Predicate.isString)

const first = (input: unknown, name: string): string => Option.getOrElse(Array.head(strings(input, name)), () => "")

const filterValue = (input: unknown, name: string): string =>
  Option.getOrElse(
    Option.flatMap(
      Array.findFirst(list(input, "Filters"), (filter) => text(filter, "Name") === name),
      (filter) => Array.head(strings(filter, "Values"))
    ),
    () => ""
  )

const tagsOf = (tags: ReadonlyArray<unknown>): Readonly<Record<string, string>> =>
  Record.fromEntries(Array.map(tags, (tag) => [text(tag, "Key"), text(tag, "Value")]))

const tagsIn = (input: unknown, resource: string) =>
  tagsOf(
    Array.flatMap(
      Array.filter(list(input, "TagSpecifications"), (spec) => text(spec, "ResourceType") === resource),
      (spec) => list(spec, "Tags")
    )
  )

const shown = (instance: ApiInstance): Answer => ({
  InstanceId: instance.id,
  State: { Name: instance.state },
  InstanceType: instance.type,
  PrivateIpAddress: instance.state === "running" ? `10.0.1.${instance.id.length}` : undefined,
  PublicIpAddress: instance.state === "running" ? "203.0.113.9" : undefined,
  Tags: Array.map(Record.toEntries(instance.tags), ([Key, Value]) => ({ Key, Value }))
})

const next: Readonly<Record<string, string>> = {
  pending: "running",
  stopping: "stopped",
  "shutting-down": "terminated"
}

const visible = (ids: ReadonlyArray<string>, name: string) => (instance: ApiInstance) => {
  if (Array.isReadonlyArrayNonEmpty(ids)) return Array.contains(ids, instance.id)

  if (instance.state === "terminated") return false

  return instance.tags["Name"] === name
}

const ruleOf = (direction: string, input: unknown): string => {
  const rule = `${direction}:${JSON.stringify(field(input, "IpPermissions"))}`

  return String.includes("0.0.0.0/0")(rule) ? "out:anywhere" : rule
}

export const fakeEc2Api = (options: FakeApiOptions = {}) => {
  const cloud = MutableRef.make<Cloud>({ instances: [], images: [], groups: [], keys: [], calls: [], ...options.cloud })
  const client = new EC2Client({ region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } })
  const odd = (what: string) => Array.contains(options.odd ?? [], what)
  const change = (update: (current: Cloud) => Cloud) => MutableRef.update(cloud, update)
  const now = () => MutableRef.get(cloud)

  const editInstance = (id: string, edit: (instance: ApiInstance) => ApiInstance) =>
    change((current) => ({
      ...current,
      instances: Array.map(current.instances, (one) => (one.id === id ? edit(one) : one))
    }))

  const editRules = (id: string, edit: (rules: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    change((current) => ({
      ...current,
      groups: Array.map(current.groups, (one) => (one.id === id ? { ...one, rules: edit(one.rules) } : one))
    }))

  const hasRule = (id: string, rule: string) =>
    Array.some(now().groups, (one) => one.id === id && Array.contains(one.rules, rule))

  const advance = (instance: ApiInstance) =>
    Option.map(Record.get(next, instance.state), (state) => editInstance(instance.id, (one) => ({ ...one, state })))

  const describeInstances = (input: unknown): Answer => {
    const matching = Array.filter(
      now().instances,
      visible(strings(input, "InstanceIds"), filterValue(input, "tag:Name"))
    )

    Array.forEach(matching, advance)

    if (odd("no reservations")) return {}

    if (odd("empty reservations")) return { Reservations: [{}, { Instances: [{}, { Tags: [{}] }] }] }

    return { Reservations: [{ Instances: Array.map(matching, shown) }] }
  }

  const runInstances = (input: unknown): Answer => {
    if (odd("run nothing")) return {}

    const instance: ApiInstance = {
      id: `i-${now().instances.length + 1}`,
      state: "pending",
      type: text(input, "InstanceType"),
      tags: tagsIn(input, "instance"),
      groups: strings(input, "SecurityGroupIds"),
      market: field(input, "InstanceMarketOptions") !== undefined
    }

    change((current) => ({ ...current, instances: [...current.instances, instance] }))

    return { Instances: [shown(instance)] }
  }

  const describeGroups = (input: unknown): Answer => {
    if (odd("no group list")) return {}
    const found = Array.filter(now().groups, (one) => one.name === filterValue(input, "group-name"))

    return { SecurityGroups: Array.map(found, (one) => ({ GroupId: one.id })) }
  }

  const createGroup = (input: unknown): Answer => {
    const id = odd("nameless group") ? undefined : `sg-${text(input, "GroupName")}`
    const group = { id: id ?? "", name: text(input, "GroupName"), rules: ["out:anywhere"] }
    change((current) => ({ ...current, groups: [...current.groups, group] }))

    return { GroupId: id }
  }

  const authorize =
    (direction: string) =>
    (input: unknown): Answer => {
      const id = text(input, "GroupId")
      const rule = ruleOf(direction, input)

      if (hasRule(id, rule)) throw refused("InvalidPermission.Duplicate")
      editRules(id, (rules) => [...rules, rule])

      return {}
    }

  const revoke = (input: unknown): Answer => {
    const id = text(input, "GroupId")
    const rule = ruleOf("out", input)

    if (!hasRule(id, rule)) throw refused("InvalidPermission.NotFound")
    editRules(id, (rules) => Array.filter(rules, (existing) => existing !== rule))

    return {}
  }

  const describeImages = (input: unknown): Answer => {
    const found = Array.filter(now().images, (one) => one.tag === filterValue(input, "tag:tether-image"))
    change((current) => ({
      ...current,
      images: Array.map(current.images, (one) => (one.state === "pending" ? { ...one, state: "available" } : one))
    }))

    if (odd("blank images")) return { Images: [{}] }

    if (odd("no image list")) return {}

    return { Images: Array.map(found, (one) => ({ ImageId: one.id, State: one.state })) }
  }

  const createImage = (input: unknown): Answer => {
    const image = {
      id: `ami-${now().images.length + 1}`,
      state: "pending",
      tag: tagsIn(input, "image")["tether-image"] ?? ""
    }

    if (!odd("lost images")) change((current) => ({ ...current, images: [...current.images, image] }))

    return { ImageId: image.id }
  }

  const deregister = (input: unknown): Answer => {
    change((current) => ({
      ...current,
      images: Array.filter(current.images, (one) => one.id !== text(input, "ImageId"))
    }))

    return {}
  }

  const power =
    (state: string) =>
    (input: unknown): Answer => {
      editInstance(first(input, "InstanceIds"), (one) => ({ ...one, state }))

      return {}
    }

  const modify = (input: unknown): Answer => {
    const groups = strings(input, "Groups")
    const type = text(field(input, "InstanceType"), "Value")
    editInstance(text(input, "InstanceId"), (one) => ({
      ...one,
      groups: Array.isReadonlyArrayNonEmpty(groups) ? groups : one.groups,
      type: type === "" ? one.type : type
    }))

    return {}
  }

  const createTags = (input: unknown): Answer => {
    const tags = tagsOf(list(input, "Tags"))
    editInstance(first(input, "Resources"), (one) => ({ ...one, tags: { ...one.tags, ...tags } }))

    return {}
  }

  const describeKeys = (input: unknown): Answer => {
    const name = first(input, "KeyNames")

    if (!Array.contains(now().keys, name)) throw refused("InvalidKeyPair.NotFound")

    return { KeyPairs: [{ KeyName: name }] }
  }

  const importKey = (input: unknown): Answer => {
    change((current) => ({ ...current, keys: [...current.keys, text(input, "KeyName")] }))

    return {}
  }

  const handlers: Readonly<Record<string, (input: unknown) => Answer>> = {
    DescribeInstancesCommand: describeInstances,
    RunInstancesCommand: runInstances,
    DescribeSecurityGroupsCommand: describeGroups,
    CreateSecurityGroupCommand: createGroup,
    AuthorizeSecurityGroupIngressCommand: authorize("in"),
    AuthorizeSecurityGroupEgressCommand: authorize("out"),
    RevokeSecurityGroupEgressCommand: revoke,
    DescribeImagesCommand: describeImages,
    CreateImageCommand: createImage,
    DeregisterImageCommand: deregister,
    StartInstancesCommand: power("pending"),
    StopInstancesCommand: power("stopping"),
    TerminateInstancesCommand: power("shutting-down"),
    ModifyInstanceAttributeCommand: modify,
    CreateTagsCommand: createTags,
    DescribeKeyPairsCommand: describeKeys,
    ImportKeyPairCommand: importKey
  }

  const answer = (command: string, input: unknown): Answer => {
    change((current) => ({ ...current, calls: [...current.calls, command] }))

    if (!Array.contains(options.broken ?? [], command)) return (handlers[command] ?? (() => ({})))(input)

    if (odd("strings")) throw "nope"
    throw refused("Broken")
  }

  client.middlewareStack.add(
    (_next, context) => (args: { readonly input: unknown }) =>
      Promise.resolve().then((): { output: ServiceOutputTypes; response: unknown } => ({
        output: { $metadata: {}, ...answer(context.commandName ?? "", args.input) },
        response: {}
      })),
    { step: "initialize", name: "fakeEc2" }
  )

  return { client, cloud }
}

export type FakeShell = {
  readonly host: string
  readonly user: string
  readonly remote: string
  readonly stdin: string
}

export type FakeBox = Instance & { readonly group: string; readonly image: string }

const refuse = (action: string) => Effect.fail(new SandboxError({ action, detail: "refused by the fake" }))

const powered: Readonly<Record<string, string>> = { start: "running", stop: "stopped", terminate: "terminated" }

export const fakeEc2With = Effect.fnUntraced(function* (config: AwsConfig) {
  const boxes = yield* Ref.make<ReadonlyArray<FakeBox>>([])
  const images = yield* Ref.make<ReadonlyArray<Image & { readonly tag: string }>>([])
  const shells = yield* Ref.make<ReadonlyArray<FakeShell>>([])
  const copies = yield* Ref.make<ReadonlyArray<string>>([])
  const calls = yield* Ref.make<ReadonlyArray<string>>([])
  const failures = yield* Ref.make<ReadonlyArray<string>>([])
  const lag = yield* Ref.make(0)
  const addressless = yield* Ref.make(0)
  const groups = { box: "sg-box", sealed: "sg-sealed", build: "sg-build" }

  const note = (call: string) => Ref.update(calls, (all) => [...all, call])

  const fails = (what: string) => Effect.map(Ref.get(failures), Array.contains(what))

  const update = (id: string, change: (box: FakeBox) => FakeBox) =>
    Ref.update(boxes, (all) => Array.map(all, (box) => (box.id === id ? change(box) : box)))

  const byId = (id: string) =>
    Effect.flatMap(Ref.get(boxes), (all) =>
      Effect.fromOption(Array.findFirst(all, (box) => box.id === id)).pipe(
        Effect.mapError(() => new SandboxError({ action: `find instance ${id}`, detail: "EC2 has no such instance" }))
      )
    )

  const withAddress = Effect.fnUntraced(function* (box: FakeBox) {
    const missing = yield* Ref.getAndUpdate(addressless, (left) => Math.max(0, left - 1))
    const reachable = missing === 0 && box.state === "running"

    return { ...box, address: reachable ? Option.some(`10.0.1.${box.id}`) : Option.none() }
  })

  const wardOpen = (host: string) =>
    Effect.map(Ref.get(boxes), (all) =>
      Array.some(all, (box) => `10.0.1.${box.id}` === host && box.group === groups.box)
    )

  const ec2 = Ec2.of({
    config,
    groups,
    patience: { schedule: Schedule.recurs(3), times: 3 },
    instances: (name) =>
      Effect.flatMap(Ref.get(boxes), (all) =>
        Effect.forEach(
          Array.filter(all, (box) => box.tags["Name"] === name && box.state !== "terminated"),
          withAddress
        )
      ),
    instance: (id) => Effect.flatMap(byId(id), withAddress),
    launch: Effect.fnUntraced(function* (options) {
      yield* note(`launch ${options.image} ${options.type} ${options.group}`)
      const all = yield* Ref.get(boxes)

      const box: FakeBox = {
        id: `${all.length + 1}`,
        state: "running",
        type: options.type,
        address: Option.none(),
        tags: options.tags,
        group: options.group,
        image: options.image
      }

      yield* Ref.set(boxes, [...all, box])

      return box
    }),
    power: Effect.fnUntraced(function* (id, power) {
      yield* note(`${power} ${id}`)

      if (yield* fails(`${power} ${id}`)) return yield* refuse(`${power} ${id}`)
      yield* update(id, (box) => ({ ...box, state: powered[power] ?? box.state }))
    }),
    settle: Effect.fnUntraced(function* (id, state) {
      const before = yield* byId(id)

      if (before.state === "stopping") yield* update(id, (box) => ({ ...box, state: "stopped" }))
      const box = yield* byId(id)

      if (box.state !== state)
        return yield* new SandboxError({ action: `wait for ${id} to be ${state}`, detail: `it is ${box.state}` })

      return yield* withAddress(box)
    }),
    retag: (id, tags) => update(id, (box) => ({ ...box, tags: { ...box.tags, ...tags } })),
    regroup: (id, group) =>
      Effect.andThen(
        note(`regroup ${id} ${group}`),
        update(id, (box) => ({ ...box, group }))
      ),
    resize: (id, type) =>
      Effect.andThen(
        note(`resize ${id} ${type}`),
        update(id, (box) => ({ ...box, type }))
      ),
    image: (tag) => Effect.map(Ref.get(images), (all) => Array.findFirst(all, (one) => one.tag === tag)),
    capture: Effect.fnUntraced(function* (id, tag) {
      yield* note(`capture ${id} ${tag}`)
      const all = yield* Ref.get(images)
      const image = { id: `ami-${all.length + 1}`, state: "available", tag }
      yield* Ref.set(images, [...all, image])

      return image.id
    }),
    discard: (image) =>
      Effect.andThen(
        note(`discard ${image}`),
        Ref.update(images, (all) => Array.filter(all, (one) => one.id !== image))
      ),
    ssh: Effect.fnUntraced(function* (host, user, remote, stdin) {
      yield* Ref.update(shells, (all) => [...all, { host, user, remote, stdin: Option.getOrElse(stdin, () => "") }])

      if (String.includes("/dev/tcp/")(remote)) {
        const behind = yield* Ref.getAndUpdate(lag, (left) => Math.max(0, left - 1))
        const open = yield* wardOpen(host)

        return { exitCode: (behind > 0 ? !open : open) ? 0 : 1, stdout: "", stderr: "" }
      }

      const failed = yield* fails(remote)

      return { exitCode: failed ? 1 : 0, stdout: `ran ${remote}`, stderr: failed ? "it broke" : "" }
    }),
    ready: () => Effect.void,
    sshArgs: (host, user) => ["ssh", `${user}@${host}`],
    copy: Effect.fnUntraced(function* (from, host, to) {
      yield* Ref.update(copies, (all) => [...all, `${from} ${host}:${to}`])
      const exitCode = (yield* fails("copy")) ? 1 : 0

      return { exitCode, stdout: "", stderr: exitCode === 0 ? "" : "scp failed" }
    })
  })

  return { ec2, layer: Layer.succeed(Ec2, ec2), boxes, images, shells, copies, calls, failures, lag, addressless }
})

export const fakeEc2 = fakeEc2With(fakeAwsConfig)
