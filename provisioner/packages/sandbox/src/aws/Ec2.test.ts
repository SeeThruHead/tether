import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Array, Effect, Layer, MutableRef, Option, Redacted, String } from "effect"
import { type FakeApiOptions, fakeAwsConfig, fakeEc2Api } from "./Ec2.fixtures.ts"
import { type AwsConfig, Ec2, Ec2Sdk, instanceType } from "./Ec2.ts"

const withEc2 = Effect.fnUntraced(function* <A, E>(
  body: (ec2: Ec2["Service"], api: ReturnType<typeof fakeEc2Api>) => Effect.Effect<A, E>,
  options: FakeApiOptions = {},
  config: AwsConfig = fakeAwsConfig
) {
  const api = fakeEc2Api(options)

  const layer = Ec2.layerWith(config).pipe(
    Layer.provide(Layer.mergeAll(Layer.succeed(Ec2Sdk, Ec2Sdk.of({ client: api.client })), BunServices.layer))
  )

  return yield* Effect.flatMap(Effect.service(Ec2), (ec2) => body(ec2, api)).pipe(Effect.provide(layer))
})

const shell = (binary: string): AwsConfig => ({
  ...fakeAwsConfig,
  ssh: { ...fakeAwsConfig.ssh, binary, scp: binary }
})

const tags = { Name: "tether-run", "tether-image": "tether-box:abc" }

describe("Ec2", () => {
  it("picks the smallest instance type that holds the CPUs and memory asked for", () => {
    expect(instanceType({ cpus: 2, memoryGiB: 2 })).toBe("t3.small")
    expect(instanceType({ cpus: 4, memoryGiB: 8 })).toBe("t3.xlarge")
    expect(instanceType({ cpus: 12, memoryGiB: 8 })).toBe("m7i.4xlarge")
    expect(instanceType({ cpus: 512, memoryGiB: 8 })).toBe("m7i.16xlarge")
  })

  it.live("imports the box key and makes three security groups once: boxes reach only the ward", () =>
    Effect.gen(function* () {
      const { groups, cloud } = yield* withEc2((ec2, api) =>
        Effect.succeed({ groups: ec2.groups, cloud: MutableRef.get(api.cloud) })
      )

      const again = yield* withEc2((_ec2, api) => Effect.succeed(MutableRef.get(api.cloud)), {
        cloud: { groups: cloud.groups, keys: cloud.keys }
      })

      const rules = (name: string) =>
        Option.getOrElse(
          Option.map(
            Array.findFirst(cloud.groups, (group) => group.name === name),
            (group) => group.rules
          ),
          () => []
        )

      expect(groups).toEqual({ box: "sg-tether-box", sealed: "sg-tether-sealed", build: "sg-tether-build" })
      expect(cloud.keys).toEqual(["tether-box"])
      expect(rules("tether-box")).toEqual([
        'in:[{"IpProtocol":"tcp","FromPort":22,"ToPort":22,"IpRanges":[{"CidrIp":"10.0.0.0/16"}]}]',
        'out:[{"IpProtocol":"tcp","FromPort":7701,"ToPort":7701,"IpRanges":[{"CidrIp":"10.0.0.2/32"}]}]'
      ])
      expect(rules("tether-sealed")).toHaveLength(1)
      expect(rules("tether-build")).toContain("out:anywhere")
      expect(again.groups).toEqual(cloud.groups)
      expect(Array.filter(again.calls, (call) => call === "ImportKeyPairCommand")).toHaveLength(0)
    })
  )

  it.live("lets a box in from a security group as well as from addresses", () =>
    Effect.gen(function* () {
      const cloud = yield* withEc2(
        (_ec2, api) => Effect.succeed(MutableRef.get(api.cloud)),
        { odd: ["no group list"] },
        { ...fakeAwsConfig, source: "sg-control" }
      )

      expect(cloud.groups[0]?.rules[0]).toContain('"UserIdGroupPairs":[{"GroupId":"sg-control"}]')
    })
  )

  it.live(
    "launches, finds, tags, moves, resizes, stops, starts and terminates an instance, waiting for each state",
    () =>
      Effect.gen(function* () {
        const result = yield* withEc2(
          Effect.fnUntraced(function* (ec2, api) {
            const launched = yield* ec2.launch({ image: "ami-1", type: "t3.small", group: ec2.groups.box, tags })
            const running = yield* ec2.settle(launched.id, "running")
            yield* ec2.retag(launched.id, { Name: "tether-renamed" })
            yield* ec2.regroup(launched.id, ec2.groups.sealed)
            yield* ec2.power(launched.id, "stop")
            yield* ec2.settle(launched.id, "stopped")
            yield* ec2.resize(launched.id, "t3.large")
            yield* ec2.power(launched.id, "start")
            const found = yield* ec2.instances("tether-renamed")
            yield* ec2.power(launched.id, "terminate")
            yield* ec2.settle(launched.id, "terminated")
            const gone = yield* ec2.instances("tether-renamed")

            return { launched, running, found, gone, cloud: MutableRef.get(api.cloud) }
          }),
          {},
          { ...fakeAwsConfig, spot: true }
        )

        const stored = result.cloud.instances[0]

        expect(result.launched.state).toBe("pending")
        expect(result.running.address).toEqual(Option.some("10.0.1.3"))
        expect(result.found.map((one) => one.tags["Name"])).toEqual(["tether-renamed"])
        expect(result.gone).toEqual([])
        expect([stored?.type, stored?.groups, stored?.market, stored?.tags["owner"]]).toEqual([
          "t3.large",
          ["sg-tether-sealed"],
          true,
          "tether"
        ])
      })
  )

  it.live("reports a public address when told to, and reads instances with missing fields", () =>
    Effect.gen(function* () {
      const publicAddress = yield* withEc2(
        Effect.fnUntraced(function* (ec2) {
          const launched = yield* ec2.launch({ image: "ami-1", type: "t3.small", group: ec2.groups.box, tags })

          return (yield* ec2.settle(launched.id, "running")).address
        }),
        {},
        { ...fakeAwsConfig, address: "public" }
      )

      const blank = yield* withEc2((ec2) => ec2.instances("anything"), { odd: ["empty reservations"] })
      const none = yield* withEc2((ec2) => ec2.instances("anything"), { odd: ["no reservations"] })

      expect(publicAddress).toEqual(Option.some("203.0.113.9"))
      expect(none).toEqual([])
      expect(blank.map((one) => [one.id, one.state, one.type, one.tags])).toEqual([
        ["", "unknown", "unknown", {}],
        ["", "unknown", "unknown", { "": "" }]
      ])
    })
  )

  it.live("saves an instance as an image, waits until it is available, finds it by tag and removes it", () =>
    Effect.gen(function* () {
      const result = yield* withEc2(
        Effect.fnUntraced(function* (ec2) {
          const launched = yield* ec2.launch({ image: "ami-base", type: "t3.small", group: ec2.groups.build, tags })
          const id = yield* ec2.capture(launched.id, "tether-box:abc")
          const found = yield* ec2.image("tether-box:abc")
          yield* ec2.discard(id)
          const gone = yield* ec2.image("tether-box:abc")

          return { id, found, gone }
        })
      )

      expect(result.found).toEqual(Option.some({ id: result.id, state: "available" }))
      expect(result.gone).toEqual(Option.none())
    })
  )

  it.live("says why an image never became available, and reads images with missing fields", () =>
    Effect.gen(function* () {
      const lost = yield* withEc2(
        Effect.fnUntraced(function* (ec2) {
          return yield* Effect.flip(ec2.capture("i-1", "tether-box:abc"))
        }),
        { odd: ["lost images"] }
      )

      const blank = yield* withEc2((ec2) => Effect.flip(ec2.capture("i-1", "tether-box:abc")), {
        odd: ["blank images"]
      })

      const unlisted = yield* withEc2((ec2) => ec2.image("tether-box:abc"), { odd: ["no image list"] })

      expect(lost.message).toBe("could not wait for the image tether-box:abc: it is gone")
      expect(blank.message).toBe("could not wait for the image tether-box:abc: it is unknown")
      expect(unlisted).toEqual(Option.none())
    })
  )

  it.live("reports what EC2 refused, an instance that never reaches a state, and one that does not exist", () =>
    Effect.gen(function* () {
      const refused = yield* withEc2(
        (ec2) => Effect.flip(ec2.launch({ image: "ami-1", type: "t3.small", group: "sg", tags })),
        {
          broken: ["RunInstancesCommand"]
        }
      )

      const empty = yield* withEc2(
        (ec2) => Effect.flip(ec2.launch({ image: "ami-1", type: "t3.small", group: "sg", tags })),
        {
          odd: ["run nothing"]
        }
      )

      const stuck = yield* withEc2(
        Effect.fnUntraced(function* (ec2) {
          const launched = yield* ec2.launch({ image: "ami-1", type: "t3.small", group: "sg", tags })

          return yield* Effect.flip(ec2.settle(launched.id, "stopped"))
        })
      )

      const missing = yield* withEc2((ec2) => Effect.flip(ec2.instance("i-404")))

      const silent = yield* withEc2((ec2) => Effect.flip(ec2.power("i-1", "stop")), {
        broken: ["StopInstancesCommand"],
        odd: ["strings"]
      })

      const keyless = yield* Effect.flip(withEc2(() => Effect.void, { broken: ["DescribeKeyPairsCommand"] }))

      const mute = yield* Effect.flip(
        withEc2(() => Effect.void, { broken: ["DescribeKeyPairsCommand"], odd: ["strings"] })
      )

      const nameless = yield* withEc2((ec2) => Effect.succeed(ec2.groups), { odd: ["nameless group"] })

      expect(refused.message).toBe("could not launch an instance on EC2: refused: Broken")
      expect(empty.message).toBe("could not launch an instance: EC2 started nothing")
      expect(stuck.message).toBe("could not wait for i-1 to be stopped: it is running")
      expect(missing.message).toBe("could not find instance i-404: EC2 has no such instance")
      expect(silent.message).toBe("could not stop i-1 on EC2: it failed without saying why")
      expect(keyless.message).toBe("could not find the box key on EC2: refused: Broken")
      expect(mute.message).toBe("could not find the box key on EC2: it failed without saying why")
      expect(nameless).toEqual({ box: "", sealed: "", build: "" })
    })
  )

  it.live("runs SSH and scp with tether's key and no host key prompts", () =>
    Effect.gen(function* () {
      const result = yield* withEc2(
        (ec2) =>
          Effect.all([ec2.ssh("10.0.1.5", "root", "bash -s", Option.some("true")), ec2.copy("/a", "10.0.1.5", "/b")]),
        {},
        shell("echo")
      )

      expect(String.trim(result[0].stdout)).toBe(
        "-i /key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 -o BatchMode=yes root@10.0.1.5 bash -s"
      )
      expect(String.trim(result[1].stdout)).toContain("/a root@10.0.1.5:/b")
    })
  )

  it.live("waits until an instance answers over SSH, and names the argv that talks to it", () =>
    Effect.gen(function* () {
      const ready = yield* withEc2(
        (ec2) => Effect.map(ec2.ready("10.0.1.5", "root"), () => ec2.sshArgs("10.0.1.5", "root")),
        {},
        shell("true")
      )

      const silent = yield* withEc2((ec2) => Effect.flip(ec2.ready("10.0.1.5", "root")), {}, shell("false"))

      expect(ready[0]).toBe("true")
      expect(ready.at(-1)).toBe("root@10.0.1.5")
      expect(silent.message).toContain("could not reach 10.0.1.5 over SSH")
    })
  )

  it.effect("builds an EC2 client for AWS or for a local endpoint", () =>
    Effect.gen(function* () {
      const aws = yield* Effect.provide(Ec2Sdk, Ec2Sdk.layer(fakeAwsConfig))

      const local = yield* Effect.provide(
        Ec2Sdk,
        Ec2Sdk.layer({
          ...fakeAwsConfig,
          endpoint: Option.some("http://127.0.0.1:4566"),
          credentials: Option.some({ accessKeyId: "test", secretAccessKey: Redacted.make("test") })
        })
      )

      const region = yield* Effect.promise(() => aws.client.config.region())
      const keys = yield* Effect.promise(() => local.client.config.credentials())

      expect(region).toBe("us-east-1")
      expect(keys.accessKeyId).toBe("test")
      expect(Layer.isLayer(Ec2.layer(fakeAwsConfig))).toBe(true)
    })
  )
})
