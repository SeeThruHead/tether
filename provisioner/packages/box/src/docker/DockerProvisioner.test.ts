import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { SandboxName, dockerCli } from "@tether/sandbox"
import { Effect, Layer, Option, Redacted, String } from "effect"
import { Limits, SecretFiles } from "../Needs.ts"
import { limitArgs, makeDockerLimits, makeDockerProvisioner, makeDockerSecretFiles } from "./DockerProvisioner.ts"

const box = SandboxName.make("tether-provisioner-test")

const missing = SandboxName.make("tether-no-such-box")

const services = Layer.mergeAll(makeDockerLimits("docker"), makeDockerSecretFiles("docker")).pipe(
  Layer.provideMerge(BunServices.layer)
)

describe("DockerProvisioner", () => {
  it("asks Docker for the CPUs and memory a box may use, with no swap beyond it", () => {
    expect(limitArgs({ cpus: 2, memoryGiB: 4 })).toEqual(["--cpus", "2", "--memory", "4g", "--memory-swap", "4g"])
  })

  it.live(
    "limits a running box and puts secret files in it that only its user can read",
    () =>
      Effect.gen(function* () {
        const docker = yield* dockerCli("docker")
        yield* docker(["rm", "-f", box], Option.none())
        yield* docker(["run", "-d", "--name", box, "alpine:3", "sleep", "60"], Option.none())
        yield* (yield* Limits).apply(box, { cpus: 1, memoryGiB: 1 })
        yield* (yield* SecretFiles).deliver(box, [{ path: "/run/secrets/db password", value: Redacted.make("s3cret") }])

        const limits = yield* docker(
          ["inspect", "-f", "{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}", box],
          Option.none()
        )

        const secret = yield* docker(
          ["exec", box, "sh", "-c", 'stat -c %a "/run/secrets/db password" && cat "/run/secrets/db password"'],
          Option.none()
        )

        const unlimited = yield* Effect.flip((yield* Limits).apply(missing, { cpus: 1, memoryGiB: 1 }))

        const undelivered = yield* Effect.flip(
          (yield* SecretFiles).deliver(missing, [{ path: "/x", value: Redacted.make("x") }])
        )

        yield* docker(["rm", "-f", box], Option.none())

        expect(String.trim(limits.stdout)).toBe("1000000000 1073741824")
        expect(secret.stdout).toBe("600\ns3cret")
        expect(unlimited.message).toContain("could not limit tether-no-such-box to 1 CPUs and 1 GiB")
        expect(undelivered.message).toContain("could not put a secret at /x in tether-no-such-box")
      }).pipe(Effect.provide(services)),
    60_000
  )

  it("puts the Docker runtime, its limits and its secret files together", () => {
    expect(Layer.isLayer(makeDockerProvisioner("docker"))).toBe(true)
  })
})
