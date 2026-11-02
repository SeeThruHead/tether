import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { SandboxName, dockerCli } from "@tether/sandbox"
import { Effect, Layer, Option, String } from "effect"
import { Limits } from "../Box.ts"
import { limitArgs, makeDockerLimits, makeDockerProvisioner } from "./DockerProvisioner.ts"

const box = SandboxName.make("tether-limits-test")

describe("DockerProvisioner", () => {
  it("asks Docker for the CPUs and memory a box may use, with no swap beyond it", () => {
    expect(limitArgs({ cpus: 2, memoryGiB: 4 })).toEqual(["--cpus", "2", "--memory", "4g", "--memory-swap", "4g"])
  })

  it.live(
    "limits a running box",
    () =>
      Effect.gen(function* () {
        const docker = yield* dockerCli("docker")
        yield* docker(["rm", "-f", box], Option.none())
        yield* docker(["run", "-d", "--name", box, "alpine:3", "sleep", "60"], Option.none())
        yield* (yield* Limits).apply(box, { cpus: 1, memoryGiB: 1 })
        const inspected = yield* docker(
          ["inspect", "-f", "{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}", box],
          Option.none()
        )
        const refused = yield* Effect.flip(
          (yield* Limits).apply(SandboxName.make("tether-no-such-box"), { cpus: 1, memoryGiB: 1 })
        )
        yield* docker(["rm", "-f", box], Option.none())

        expect(String.trim(inspected.stdout)).toBe("1000000000 1073741824")
        expect(refused.message).toContain("could not limit tether-no-such-box to 1 CPUs and 1 GiB")
      }).pipe(Effect.provide(makeDockerLimits("docker").pipe(Layer.provideMerge(BunServices.layer)))),
    60_000
  )

  it("puts the Docker runtime and its limits together", () => {
    expect(Layer.isLayer(makeDockerProvisioner("docker"))).toBe(true)
  })
})
