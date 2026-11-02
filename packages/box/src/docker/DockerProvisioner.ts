import { type Egress, defaultEgress, dockerCli, makeDockerRuntime, succeed } from "@tether/sandbox"
import { Effect, Layer, Option } from "effect"
import { type Limit, Limits } from "../Box.ts"

export const limitArgs = (limit: Limit): ReadonlyArray<string> => [
  "--cpus",
  `${limit.cpus}`,
  "--memory",
  `${limit.memoryGiB}g`,
  "--memory-swap",
  `${limit.memoryGiB}g`
]

export const makeDockerLimits = (binary: string) =>
  Layer.effect(
    Limits,
    Effect.map(dockerCli(binary), (docker) =>
      Limits.of({
        apply: Effect.fn("DockerLimits.apply")(function* (name, limit) {
          yield* succeed(
            `limit ${name} to ${limit.cpus} CPUs and ${limit.memoryGiB} GiB`,
            yield* docker(["update", ...limitArgs(limit), name], Option.none())
          )
        })
      })
    )
  )

export const makeDockerProvisioner = (binary: string, egress: Egress = defaultEgress) =>
  Layer.mergeAll(makeDockerRuntime(binary, egress), makeDockerLimits(binary))

export const DockerProvisioner = makeDockerProvisioner("docker")
