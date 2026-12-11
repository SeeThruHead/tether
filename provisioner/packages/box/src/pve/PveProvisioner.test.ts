import { describe, expect, it } from "@effect/vitest"
import { SandboxName } from "@tether/sandbox"
import { fakeConfig, fakePve } from "@tether/sandbox/testing"
import { Array, Effect, Layer, Option, Redacted, Ref, String } from "effect"
import { Limits, SecretFiles } from "../Needs.ts"
import { PveLimits, PveSecretFiles, makePveProvisioner } from "./PveProvisioner.ts"

type Fake = Effect.Success<typeof fakePve>

const box = SandboxName.make("tether-run")

const withServices = Effect.fnUntraced(function* <A, E>(
  body: (limits: Limits["Service"], files: SecretFiles["Service"], fake: Fake) => Effect.Effect<A, E>
) {
  const fake = yield* fakePve
  yield* Ref.update(fake.vms, (all) => [
    ...all,
    { vmid: 101, name: box, status: "running", template: 0, description: "", cores: 2, memory: 2048, rules: [] }
  ])

  return yield* Effect.all([Effect.service(Limits), Effect.service(SecretFiles)]).pipe(
    Effect.flatMap(([limits, files]) => body(limits, files, fake)),
    Effect.provide(Layer.mergeAll(PveLimits, PveSecretFiles).pipe(Layer.provide(fake.layer)))
  )
})

describe("PveProvisioner", () => {
  it.effect("sizes a VM, rebooting it only when it is running and its size changed", () =>
    withServices(
      Effect.fnUntraced(function* (limits: Limits["Service"], _files: SecretFiles["Service"], fake: Fake) {
        yield* limits.apply(box, { cpus: 2, memoryGiB: 2 })
        const unchanged = yield* Ref.get(fake.calls)
        yield* limits.apply(box, { cpus: 1, memoryGiB: 1 })
        yield* Ref.update(
          fake.vms,
          Array.map((vm) => (vm.name === box ? { ...vm, status: "stopped" } : vm))
        )
        yield* limits.apply(box, { cpus: 4, memoryGiB: 4 })
        const vms = yield* Ref.get(fake.vms)
        const vm = Array.findFirst(vms, (found) => found.name === box)
        const calls = yield* Ref.get(fake.calls)
        const missing = yield* Effect.flip(limits.apply(SandboxName.make("nobody"), { cpus: 1, memoryGiB: 1 }))

        expect(unchanged).toEqual(["GET /nodes/pve1/qemu/101/config"])
        expect(Array.filter(calls, String.endsWith("/status/reboot"))).toHaveLength(1)
        expect(Option.map(vm, (found) => [found.cores, found.memory])).toEqual(Option.some([4, 4096]))
        expect(missing.message).toBe("could not find nobody: no such box on Proxmox")
      })
    )
  )

  it.effect("writes secret files into a VM over SSH as root, and reports one it could not write", () =>
    withServices(
      Effect.fnUntraced(function* (_limits: Limits["Service"], files: SecretFiles["Service"], fake: Fake) {
        yield* files.deliver(box, [{ path: "/run/secrets/db password", value: Redacted.make("s3cret") }])
        const [shell] = yield* Ref.get(fake.shells)
        yield* Ref.set(fake.failures, [`sh -c 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"' sh '/x'`])
        const failed = yield* Effect.flip(files.deliver(box, [{ path: "/x", value: Redacted.make("x") }]))
        const missing = yield* Effect.flip(files.deliver(SandboxName.make("nobody"), []))

        expect([shell?.user, shell?.remote, shell?.stdin]).toEqual([
          "root",
          `sh -c 'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"' sh '/run/secrets/db password'`,
          "s3cret"
        ])
        expect(failed.message).toBe("could not put a secret at /x in tether-run: it broke")
        expect(missing.message).toBe("could not find nobody: no such box on Proxmox")
      })
    )
  )

  it("puts the Proxmox runtime, its limits and its secret files together", () => {
    expect(Layer.isLayer(makePveProvisioner(fakeConfig))).toBe(true)
  })
})
