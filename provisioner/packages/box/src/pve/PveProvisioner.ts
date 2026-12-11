import { Pve, type PveConfig, PveRuntime, SandboxError, quote } from "@tether/sandbox"
import { Effect, Layer, Option, Redacted, Schema, String } from "effect"
import { Limits, SecretFiles } from "../Needs.ts"

const Upid = Schema.NullOr(Schema.String)

const Size = Schema.Struct({
  cores: Schema.optional(Schema.Int),
  memory: Schema.optional(Schema.Union([Schema.Int, Schema.String]))
})

const writeSecret = 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"'

const missing = (name: string) => new SandboxError({ action: `find ${name}`, detail: "no such box on Proxmox" })

export const PveLimits = Layer.effect(
  Limits,
  Effect.map(Effect.service(Pve), (pve) =>
    Limits.of({
      apply: Effect.fn("PveLimits.apply")(function* (name, limit) {
        const found = yield* pve.vm(name)
        const vm = yield* Effect.fromOption(found).pipe(Effect.mapError(() => missing(name)))
        const path = `/nodes/${pve.config.node}/qemu/${vm.vmid}`
        const memory = limit.memoryGiB * 1024
        const current = yield* pve.call("GET", `${path}/config`, Size)

        if (current.cores === limit.cpus && Number(current.memory) === memory) return
        yield* pve.call("PUT", `${path}/config`, Upid, { cores: limit.cpus, memory })

        if (vm.status !== "running") return
        const rebooting = yield* pve.call("POST", `${path}/status/reboot`, Upid)
        yield* pve.task(rebooting)
        const host = yield* pve.address(vm.vmid)
        yield* pve.ready(host, "root")
      })
    })
  )
)

export const PveSecretFiles = Layer.effect(
  SecretFiles,
  Effect.map(Effect.service(Pve), (pve) =>
    SecretFiles.of({
      deliver: Effect.fn("PveSecretFiles.deliver")(function* (name, files) {
        const found = yield* pve.vm(name)
        const vm = yield* Effect.fromOption(found).pipe(Effect.mapError(() => missing(name)))
        const host = yield* pve.address(vm.vmid)
        yield* Effect.forEach(
          files,
          Effect.fnUntraced(function* (file) {
            const result = yield* pve.ssh(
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

export const makePveProvisioner = (config: PveConfig) =>
  Layer.mergeAll(PveRuntime, PveLimits, PveSecretFiles).pipe(Layer.provideMerge(Pve.layer(config)))
