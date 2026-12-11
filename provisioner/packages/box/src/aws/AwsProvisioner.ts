import { type AwsConfig, AwsRuntime, Ec2, SandboxError, instanceType, quote } from "@tether/sandbox"
import { Array, Effect, Layer, Option, Redacted, String } from "effect"
import { Limits, SecretFiles } from "../Needs.ts"

const writeSecret = 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"'

const missing = (name: string) => new SandboxError({ action: `find ${name}`, detail: "no such box on EC2" })

const up = ["pending", "running"]

export const AwsLimits = Layer.effect(
  Limits,
  Effect.map(Effect.service(Ec2), (ec2) => {
    const named = Effect.fnUntraced(function* (name: string) {
      const found = yield* ec2.instances(name)

      return yield* Effect.fromOption(Array.head(found)).pipe(Effect.mapError(() => missing(name)))
    })

    const reachable = Effect.fnUntraced(function* (id: string) {
      yield* ec2.settle(id, "running")
      const found = yield* ec2.instance(id)

      const host = yield* Effect.fromOption(found.address).pipe(
        Effect.mapError(() => new SandboxError({ action: `find the address of ${id}`, detail: "it has none" }))
      )

      yield* ec2.ready(host, "root")
    })

    return Limits.of({
      apply: Effect.fn("AwsLimits.apply")(function* (name, limit) {
        const instance = yield* named(name)
        const type = instanceType(limit)

        if (instance.type === type) return
        const running = Array.contains(up, instance.state)

        if (running) yield* ec2.power(instance.id, "stop")
        yield* ec2.settle(instance.id, "stopped")
        yield* ec2.resize(instance.id, type)

        if (!running) return
        yield* ec2.power(instance.id, "start")
        yield* reachable(instance.id)
      })
    })
  })
)

export const AwsSecretFiles = Layer.effect(
  SecretFiles,
  Effect.map(Effect.service(Ec2), (ec2) =>
    SecretFiles.of({
      deliver: Effect.fn("AwsSecretFiles.deliver")(function* (name, files) {
        const found = yield* ec2.instances(name)
        const instance = yield* Effect.fromOption(Array.head(found)).pipe(Effect.mapError(() => missing(name)))

        const host = yield* Effect.fromOption(instance.address).pipe(
          Effect.mapError(() => new SandboxError({ action: `find the address of ${name}`, detail: "it has none" }))
        )

        yield* Effect.forEach(
          files,
          Effect.fnUntraced(function* (file) {
            const result = yield* ec2.ssh(
              host,
              "root",
              `sh -c ${quote(writeSecret)} sh ${quote(file.path)}`,
              Option.some(Redacted.value(file.value))
            )

            if (result.exitCode === 0) return

            return yield* new SandboxError({
              action: `put a secret at ${file.path} in ${name}`,
              detail: String.trim(result.stderr)
            })
          }),
          { discard: true }
        )
      })
    })
  )
)

export const makeAwsProvisioner = (config: AwsConfig) =>
  Layer.mergeAll(AwsRuntime, AwsLimits, AwsSecretFiles).pipe(Layer.provideMerge(Ec2.layer(config)))
