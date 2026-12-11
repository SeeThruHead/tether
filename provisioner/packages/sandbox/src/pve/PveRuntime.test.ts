import { describe, expect, it } from "@effect/vitest"
import { Token } from "@tether/ward"
import { Array, Effect, Layer, Option, Ref, pipe } from "effect"
import { Runtime, SandboxName } from "../Runtime.ts"
import * as Spec from "../Spec.ts"
import { fakePve } from "./Pve.fixtures.ts"
import { PveRuntime, buildScript, proxyLines, templateName } from "./PveRuntime.ts"

type Fake = Effect.Success<typeof fakePve>

const spec = pipe(
  Spec.from("debian:13-slim"),
  Spec.install("git"),
  Spec.file("/etc/motd", "it's tether"),
  Spec.setup("git --version"),
  Spec.env("LANG", "C.UTF-8")
)

const box = SandboxName.make("tether-run")

const token = Token.make("test-token-not-a-secret")

const image = "tether-sandbox:abc"

const proxy = `http://${token}:ward@tether-gate:7701`

const withRuntime = Effect.fnUntraced(function* <A, E>(
  body: (runtime: Runtime["Service"], fake: Fake) => Effect.Effect<A, E>
) {
  const fake = yield* fakePve

  return yield* Effect.flatMap(Effect.service(Runtime), (runtime) => body(runtime, fake)).pipe(
    Effect.provide(PveRuntime.pipe(Layer.provide(fake.layer)))
  )
})

const started = Effect.fnUntraced(function* (runtime: Runtime["Service"]) {
  yield* runtime.image(spec, image)
  yield* runtime.start({ name: box, image, token, proxy })
})

const vmNamed = (fake: Fake, name: string) =>
  Effect.map(Ref.get(fake.vms), (all) => Array.findFirst(all, (vm) => vm.name === name))

describe("PveRuntime", () => {
  it("turns a spec into a script that waits for the VM's own setup, installs, writes files and lets root log in", () => {
    const script = buildScript(spec)

    expect(script).toContain("cloud-init status --wait")
    expect(script).toContain("disable_root: false")
    expect(script).toContain("apt-get -o DPkg::Lock::Timeout=300 install -y -q --no-install-recommends git")
    expect(script).toContain(`cat > '/etc/motd' <<'TETHER_FILE'\nit's tether\nTETHER_FILE`)
    expect(script).toContain(`printf '%s\\n' 'LANG="C.UTF-8"' >> /etc/environment`)
    expect(buildScript(Spec.from("debian:13-slim"))).not.toContain("apt-get")
    expect(templateName(image)).toBe("tether-sandbox-abc")
  })

  it("points a box at the ward's address on the network, keeping its token", () => {
    expect(proxyLines(proxy, { host: "192.168.0.29", port: 7701 })).toBe(
      [
        `HTTPS_PROXY=http://${token}:ward@192.168.0.29:7701`,
        `https_proxy=http://${token}:ward@192.168.0.29:7701`,
        `HTTP_PROXY=http://${token}:ward@192.168.0.29:7701`,
        `http_proxy=http://${token}:ward@192.168.0.29:7701`,
        "NO_PROXY=localhost,127.0.0.1,0.0.0.0,::1,[::1],::,[::]",
        "no_proxy=localhost,127.0.0.1,0.0.0.0,::1,[::1],::,[::]",
        ""
      ].join("\n")
    )
  })

  it.effect("builds a template from a spec once, as the cloud image's user, and reuses it", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        const first = yield* runtime.image(spec, image)
        const second = yield* runtime.image(spec, image)
        const template = yield* vmNamed(fake, "tether-sandbox-abc")
        const [build] = yield* Ref.get(fake.shells)

        expect([first.built, second.built]).toEqual([true, false])
        expect(Option.map(template, (vm) => [vm.template, vm.status])).toEqual(Option.some([1, "stopped"]))
        expect([build?.user, build?.remote, build?.stdin]).toEqual(["debian", "sudo bash -s", buildScript(spec)])
      })
    )
  )

  it.effect("throws away a half-built template before building it again, and reports a failed build", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* Ref.set(fake.failures, ["sudo bash -s"])
        const failed = yield* Effect.flip(runtime.image(spec, image))
        yield* Ref.set(fake.failures, [])
        yield* runtime.image(spec, image)
        const vms = yield* Ref.get(fake.vms)
        const named = Array.filter(vms, (vm) => vm.name === "tether-sandbox-abc")

        expect(failed.message).toBe("could not build tether-sandbox-abc: it broke")
        expect(named).toHaveLength(1)
      })
    )
  )

  it.effect("starts a box from its template behind a firewall that lets in tether's SSH and out only the ward", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        const found = yield* runtime.find(box)
        const vm = yield* vmNamed(fake, box)
        const calls = yield* Ref.get(fake.calls)
        const shells = yield* Ref.get(fake.shells)
        const environment = Array.findFirst(shells, (shell) => shell.remote === "cat >> /etc/environment")

        expect(found).toEqual(Option.some({ image, token, running: true }))
        expect(Option.map(vm, (one) => one.rules.map((rule) => rule.comment))).toEqual(Option.some(["tether", "ward"]))
        expect(calls).toContain("PUT /nodes/pve1/qemu/101/firewall/options")
        expect(Option.map(environment, (shell) => [shell.user, shell.stdin])).toEqual(
          Option.some(["root", proxyLines(proxy, { host: "192.168.0.29", port: 7701 })])
        )
      })
    )
  )

  it.effect("replaces a box of the same name, and refuses to start one whose template is missing", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.update(
          fake.vms,
          Array.map((vm) => (vm.name === box ? { ...vm, status: "stopped" } : vm))
        )
        yield* runtime.start({ name: box, image, token, proxy })
        const missing = yield* Effect.flip(runtime.start({ name: box, image: "tether-sandbox:none", token, proxy }))
        const vms = yield* Ref.get(fake.vms)
        const boxes = Array.filter(vms, (vm) => vm.name === box)

        expect(boxes).toHaveLength(0)
        expect(missing.message).toBe("could not find tether-sandbox-none: no such box on Proxmox")
      })
    )
  )

  it.effect("reports a box it could not point at the ward", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* runtime.image(spec, image)
        yield* Ref.set(fake.failures, ["cat >> /etc/environment"])
        const error = yield* Effect.flip(runtime.start({ name: box, image, token, proxy }))

        expect(error.message).toBe("could not point tether-run at the ward: it broke")
      })
    )
  )

  it.effect("finds nothing for a missing box, a template, or a VM tether did not label", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* runtime.image(spec, image)
        yield* Ref.update(fake.vms, (all) => [
          ...all,
          {
            vmid: 500,
            name: "stranger",
            status: "running",
            template: 0,
            description: "hello",
            cores: 1,
            memory: 512,
            rules: []
          }
        ])

        const found = yield* Effect.forEach(["nobody", "tether-sandbox-abc", "stranger", "blank"], (name) =>
          runtime.find(SandboxName.make(name))
        )

        expect(found).toEqual([Option.none(), Option.none(), Option.none(), Option.none()])
      })
    )
  )

  it.effect("runs commands, copies files, attaches, renames, resumes and removes a box", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        const ran = yield* runtime.exec(box, "bun test")
        yield* runtime.upload(box, "/host/pi-env", "/usr/local/bin/pi-env")
        const argv = yield* runtime.attach(box, ["/usr/local/bin/pi-env"])
        const renamed = SandboxName.make("tether-renamed")
        yield* runtime.rename(box, renamed)
        yield* runtime.resume(renamed)
        yield* runtime.remove(renamed)
        yield* runtime.remove(renamed)
        const shells = yield* Ref.get(fake.shells)
        const last = Array.last(Array.filter(shells, (shell) => shell.remote === "bash -s"))
        const copies = yield* Ref.get(fake.copies)
        const gone = yield* vmNamed(fake, renamed)
        const calls = yield* Ref.get(fake.calls)

        expect(ran.stdout).toBe("ran bash -s")
        expect(Option.map(last, (shell) => shell.stdin)).toEqual(Option.some("bun test"))
        expect(copies).toEqual(["/host/pi-env 10.0.0.101:/usr/local/bin/pi-env"])
        expect(argv).toEqual(["ssh", "root@10.0.0.101", "/usr/local/bin/pi-env"])
        expect(gone).toEqual(Option.none())
        expect(calls).toContain("POST /nodes/pve1/qemu/101/status/stop")
      })
    )
  )

  it.effect("reports a copy that failed and a box that is not there", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.set(fake.failures, ["copy"])
        const copy = yield* Effect.flip(runtime.upload(box, "/a", "/b"))
        const missing = yield* Effect.flip(runtime.exec(SandboxName.make("nobody"), "true"))

        expect(copy.message).toBe("could not copy /a into tether-run: scp failed")
        expect(missing.message).toBe("could not find nobody: no such box on Proxmox")
      })
    )
  )

  it.effect("seals a box by turning off its ward rule, and waits until the firewall has applied it", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.set(fake.lag, 1)
        yield* runtime.seal(box)

        const sealed = yield* vmNamed(fake, box).pipe(
          Effect.map(Option.map((vm) => vm.rules.map((rule) => rule.enable)))
        )

        yield* runtime.unseal(box)

        const unsealed = yield* vmNamed(fake, box).pipe(
          Effect.map(Option.map((vm) => vm.rules.map((rule) => rule.enable)))
        )

        yield* Ref.set(fake.lag, 5)
        const stuck = yield* Effect.flip(runtime.seal(box))
        yield* Ref.set(fake.lag, 5)
        const stuckOpen = yield* Effect.flip(runtime.unseal(box))

        expect([sealed, unsealed]).toEqual([Option.some([1, 0]), Option.some([1, 1])])
        expect(stuck.message).toBe(
          "could not take tether-run off the network: the firewall has not applied the change yet"
        )
        expect(stuckOpen.message).toContain("could not put tether-run back on the network")
      })
    )
  )

  it.effect("refuses to seal a box with no ward rule", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.update(
          fake.vms,
          Array.map((vm) => (vm.name === box ? { ...vm, rules: [] } : vm))
        )
        const error = yield* Effect.flip(runtime.seal(box))

        expect(error.message).toBe("could not find tether-run's ward rule: it has none")
      })
    )
  )
})
