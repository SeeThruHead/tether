import { type Egress, defaultEgress, dockerCli, makeDockerRuntime, succeed } from "@tether/sandbox"
import { Effect, Layer, Option, Redacted } from "effect"
import { type Limit, Limits, SecretFiles } from "../Needs.ts"

export const limitArgs = (limit: Limit): ReadonlyArray<string> => [
  "--cpus",
  `${limit.cpus}`,
  "--memory",
  `${limit.memoryGiB}g`,
  "--memory-swap",
  `${limit.memoryGiB}g`
]

const writeSecret = 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"'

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

export const makeDockerSecretFiles = (binary: string) =>
  Layer.effect(
    SecretFiles,
    Effect.map(dockerCli(binary), (docker) =>
      SecretFiles.of({
        deliver: Effect.fn("DockerSecretFiles.deliver")(function* (name, files) {
          yield* Effect.forEach(
            files,
            Effect.fnUntraced(function* (file) {
              yield* succeed(
                `put a secret at ${file.path} in ${name}`,
                yield* docker(
                  ["exec", "-i", name, "sh", "-c", writeSecret, "sh", file.path],
                  Option.some(Redacted.value(file.value))
                )
              )
            }),
            { discard: true }
          )
        })
      })
    )
  )

export const makeDockerProvisioner = (binary: string, egress: Egress = defaultEgress) =>
  Layer.mergeAll(makeDockerRuntime(binary, egress), makeDockerLimits(binary), makeDockerSecretFiles(binary))

export const DockerProvisioner = makeDockerProvisioner("docker")
