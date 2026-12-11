import { describe, expect, it } from "@effect/vitest"
import { SandboxName } from "@tether/sandbox"
import { fakeAwsConfig, fakeEc2 } from "@tether/sandbox/testing"
import { Array, Effect, Layer, Option, Redacted, Ref } from "effect"
import { Limits, SecretFiles } from "../Needs.ts"
import { AwsLimits, AwsSecretFiles, makeAwsProvisioner } from "./AwsProvisioner.ts"

type Fake = Effect.Success<typeof fakeEc2>

const box = SandboxName.make("tether-run")

const withServices = Effect.fnUntraced(function* <A, E>(
  body: (limits: Limits["Service"], files: SecretFiles["Service"], fake: Fake) => Effect.Effect<A, E>
) {
  const fake = yield* fakeEc2
  yield* fake.ec2.launch({ image: "ami-1", type: "t3.small", group: "sg-box", tags: { Name: box } })

  return yield* Effect.all([Effect.service(Limits), Effect.service(SecretFiles)]).pipe(
    Effect.flatMap(([limits, files]) => body(limits, files, fake)),
    Effect.provide(Layer.mergeAll(AwsLimits, AwsSecretFiles).pipe(Layer.provide(fake.layer)))
  )
})

describe("AwsProvisioner", () => {
  it.effect(
    "sizes a box by changing its instance type, stopping it first and starting it again if it was running",
    () =>
      withServices(
        Effect.fnUntraced(function* (limits: Limits["Service"], _files: SecretFiles["Service"], fake: Fake) {
          yield* limits.apply(box, { cpus: 2, memoryGiB: 2 })
          const unchanged = yield* Ref.get(fake.calls)
          yield* limits.apply(box, { cpus: 4, memoryGiB: 8 })
          const [resized] = yield* fake.ec2.instances(box)
          yield* fake.ec2.power("1", "stop")
          yield* limits.apply(box, { cpus: 8, memoryGiB: 32 })
          const [stopped] = yield* Ref.get(fake.boxes)
          const calls = yield* Ref.get(fake.calls)
          const missing = yield* Effect.flip(limits.apply(SandboxName.make("nobody"), { cpus: 1, memoryGiB: 1 }))

          expect(unchanged).toEqual(["launch ami-1 t3.small sg-box"])
          expect([resized?.type, resized?.state]).toEqual(["t3.xlarge", "running"])
          expect([stopped?.type, stopped?.state]).toEqual(["t3.2xlarge", "stopped"])
          expect(Array.filter(calls, (call) => call === "start 1")).toHaveLength(1)
          expect(missing.message).toBe("could not find nobody: no such box on EC2")
        })
      )
  )

  it.effect("reports a resized box that comes back without an address", () =>
    withServices(
      Effect.fnUntraced(function* (limits: Limits["Service"], _files: SecretFiles["Service"], fake: Fake) {
        yield* Ref.set(fake.addressless, 4)
        const error = yield* Effect.flip(limits.apply(box, { cpus: 4, memoryGiB: 8 }))

        expect(error.message).toBe("could not find the address of 1: it has none")
      })
    )
  )

  it.effect("writes secret files into a box over SSH as root, and reports one it could not write", () =>
    withServices(
      Effect.fnUntraced(function* (_limits: Limits["Service"], files: SecretFiles["Service"], fake: Fake) {
        yield* files.deliver(box, [{ path: "/run/secrets/db password", value: Redacted.make("s3cret") }])
        const [shell] = yield* Ref.get(fake.shells)
        yield* Ref.set(fake.failures, [`sh -c 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"' sh '/x'`])
        const failed = yield* Effect.flip(files.deliver(box, [{ path: "/x", value: Redacted.make("x") }]))
        const missing = yield* Effect.flip(files.deliver(SandboxName.make("nobody"), []))
        yield* Ref.set(fake.addressless, 1)
        const addressless = yield* Effect.flip(files.deliver(box, []))

        expect([shell?.user, shell?.remote, shell?.stdin]).toEqual([
          "root",
          `sh -c 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"' sh '/run/secrets/db password'`,
          "s3cret"
        ])
        expect(failed.message).toBe("could not put a secret at /x in tether-run: it broke")
        expect(missing.message).toBe("could not find nobody: no such box on EC2")
        expect(addressless.message).toBe("could not find the address of tether-run: it has none")
      })
    )
  )

  it("puts the AWS runtime, its limits and its secret files together", () => {
    expect(Layer.isLayer(makeAwsProvisioner(fakeAwsConfig))).toBe(true)
    expect(Option.isNone(fakeAwsConfig.endpoint)).toBe(true)
  })
})
