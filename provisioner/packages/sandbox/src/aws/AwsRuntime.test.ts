import { describe, expect, it } from "@effect/vitest"
import { Token } from "@tether/ward"
import { Array, Effect, Layer, Option, Ref, pipe } from "effect"
import { Runtime, SandboxName } from "../Runtime.ts"
import { proxyLines } from "../Shell.ts"
import * as Spec from "../Spec.ts"
import { AwsRuntime, bakeScript, builderName } from "./AwsRuntime.ts"
import { fakeAwsConfig, fakeEc2With } from "./Ec2.fixtures.ts"
import type { AwsConfig } from "./Ec2.ts"

type Fake = Effect.Success<ReturnType<typeof fakeEc2With>>

const spec = pipe(
  Spec.from("debian:13-slim"),
  Spec.install("git"),
  Spec.file("/etc/motd", "it's tether"),
  Spec.setup("git --version"),
  Spec.env("LANG", "C.UTF-8")
)

const box = SandboxName.make("tether-run")

const token = Token.make("test-token-not-a-secret")

const image = "tether-box:abc"

const proxy = `http://${token}:ward@tether-gate:7701`

const withRuntime = Effect.fnUntraced(function* <A, E>(
  body: (runtime: Runtime["Service"], fake: Fake) => Effect.Effect<A, E>,
  config: AwsConfig = fakeAwsConfig
) {
  const fake = yield* fakeEc2With(config)

  return yield* Effect.flatMap(Effect.service(Runtime), (runtime) => body(runtime, fake)).pipe(
    Effect.provide(AwsRuntime.pipe(Layer.provide(fake.layer)))
  )
})

const started = Effect.fnUntraced(function* (runtime: Runtime["Service"]) {
  yield* runtime.image(spec, image)
  yield* runtime.start({ name: box, image, token, proxy })
})

const named = (fake: Fake, name: string) =>
  Effect.map(Ref.get(fake.boxes), (all) => Array.filter(all, (one) => one.tags["Name"] === name))

describe("AwsRuntime", () => {
  it("turns a spec into a script that waits for cloud-init where there is one, installs and writes files", () => {
    const script = bakeScript(spec)

    expect(script).toContain("if command -v cloud-init >/dev/null; then cloud-init status --wait")
    expect(script).toContain("disable_root: false")
    expect(script).toContain("apt-get -o DPkg::Lock::Timeout=300 install -y -q --no-install-recommends git")
    expect(script).toContain(`cat > '/etc/motd' <<'TETHER_FILE'\nit's tether\nTETHER_FILE`)
    expect(script).toContain(`printf '%s\\n' 'LANG="C.UTF-8"' >> /etc/environment`)
    expect(bakeScript(Spec.from("debian:13-slim"))).not.toContain("apt-get")
    expect(builderName(image)).toBe("tether-build-tether-box-abc")
  })

  it.effect(
    "bakes an image once on a builder from the base image, as its user with sudo, then removes the builder",
    () =>
      withRuntime(
        Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
          const first = yield* runtime.image(spec, image)
          const second = yield* runtime.image(spec, image)
          const [bake] = yield* Ref.get(fake.shells)
          const calls = yield* Ref.get(fake.calls)
          const builders = yield* named(fake, builderName(image))

          expect([first.built, second.built]).toEqual([true, false])
          expect([bake?.user, bake?.remote, bake?.stdin]).toEqual(["admin", "sudo bash -s", bakeScript(spec)])
          expect(calls).toEqual(["launch ami-debian13 t3.small sg-build", "capture 1 tether-box:abc", "terminate 1"])
          expect(builders.map((one) => one.state)).toEqual(["terminated"])
        })
      )
  )

  it.effect("bakes as root without sudo when the base image logs in as root", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* runtime.image(spec, image)
        const [bake] = yield* Ref.get(fake.shells)

        expect([bake?.user, bake?.remote]).toEqual(["root", "bash -s"])
      }),
      { ...fakeAwsConfig, base: { image: "ami-tether-debian13", user: "root" } }
    )
  )

  it.effect("throws away a stale image and a leftover builder before baking again, and reports a failed bake", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* Ref.set(fake.images, [{ id: "ami-old", state: "failed", tag: image }])
        yield* Ref.set(fake.failures, ["sudo bash -s"])
        const failed = yield* Effect.flip(runtime.image(spec, image))
        yield* Ref.set(fake.failures, [])
        yield* Ref.update(fake.boxes, (all) => Array.map(all, (one) => ({ ...one, state: "running" })))
        yield* runtime.image(spec, image)
        const calls = yield* Ref.get(fake.calls)
        const images = yield* Ref.get(fake.images)

        expect(failed.message).toBe("could not build tether-box:abc: it broke")
        expect(calls).toContain("discard ami-old")
        expect(Array.filter(calls, (call) => call === "terminate 1")).toHaveLength(2)
        expect(images.map((one) => one.state)).toEqual(["available"])
      })
    )
  )

  it.effect("keeps the baked image when the builder cannot be removed", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* Ref.set(fake.failures, ["terminate 1"])
        const baked = yield* runtime.image(spec, image)

        expect(baked.built).toBe(true)
      })
    )
  )

  it.effect("starts a box from its image in the box security group, labelled, and points it at the ward", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        const found = yield* runtime.find(box)
        const [instance] = yield* named(fake, box)
        const shells = yield* Ref.get(fake.shells)
        const environment = Array.findFirst(shells, (shell) => shell.remote === "cat >> /etc/environment")

        expect(found).toEqual(Option.some({ image, token, running: true }))
        expect([instance?.group, instance?.image, instance?.type]).toEqual(["sg-box", "ami-1", "t3.small"])
        expect(Option.map(environment, (shell) => [shell.user, shell.stdin])).toEqual(
          Option.some(["root", proxyLines(proxy, { host: "10.0.0.2", port: 7701 })])
        )
      })
    )
  )

  it.effect("replaces a box of the same name, and refuses to start one whose image is missing", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* runtime.start({ name: box, image, token, proxy })
        const all = yield* named(fake, box)
        const live = Array.filter(all, (one) => one.state !== "terminated")
        const missing = yield* Effect.flip(runtime.start({ name: box, image: "tether-box:none", token, proxy }))

        expect(live).toHaveLength(1)
        expect(missing.message).toBe("could not find the image tether-box:none: EC2 has no such image")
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

  it.effect("finds nothing for a missing box or one tether did not label", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* fake.ec2.launch({ image: "ami-1", type: "t3.small", group: "sg-box", tags: { Name: "stranger" } })
        const found = yield* Effect.forEach(["nobody", "stranger"], (name) => runtime.find(SandboxName.make(name)))

        expect(found).toEqual([Option.none(), Option.none()])
      })
    )
  )

  it.effect("resumes a stopped or stopping box, and leaves a running one running", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        const [instance] = yield* named(fake, box)
        const id = instance?.id ?? ""
        yield* fake.ec2.power(id, "stop")
        const stopped = yield* runtime.find(box)
        yield* runtime.resume(box)
        yield* Ref.update(fake.boxes, (all) =>
          Array.map(all, (one) => (one.id === id ? { ...one, state: "stopping" } : one))
        )
        yield* runtime.resume(box)
        yield* runtime.resume(box)
        const calls = yield* Ref.get(fake.calls)

        expect(Option.map(stopped, (one) => one.running)).toEqual(Option.some(false))
        expect(Array.filter(calls, (call) => call === `start ${id}`)).toHaveLength(2)
      })
    )
  )

  it.effect("runs commands, copies files, attaches, renames and removes a box, waiting for its address", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.set(fake.addressless, 1)
        const ran = yield* runtime.exec(box, "bun test")
        yield* runtime.upload(box, "/host/pi-env", "/home/box/pi-env")
        const argv = yield* runtime.attach(box, ["/home/box/pi-env"])
        const renamed = SandboxName.make("tether-renamed")
        yield* runtime.rename(box, renamed)
        yield* runtime.remove(renamed)
        yield* runtime.remove(renamed)
        const copies = yield* Ref.get(fake.copies)
        const all = yield* named(fake, renamed)
        const live = Array.filter(all, (one) => one.state !== "terminated")
        const missing = yield* Effect.flip(runtime.exec(box, "true"))

        expect(ran.stdout).toBe("ran bash -s")
        expect(copies).toEqual(["/host/pi-env 10.0.1.2:/home/box/pi-env"])
        expect(argv).toEqual(["ssh", "root@10.0.1.2", "/home/box/pi-env"])
        expect(live).toEqual([])
        expect(missing.message).toBe("could not find tether-run: no such box on EC2")
      })
    )
  )

  it.effect("reports a box that never gets an address and a file it could not copy", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.set(fake.failures, ["copy"])
        const copy = yield* Effect.flip(runtime.upload(box, "/a", "/b"))
        yield* Ref.set(fake.addressless, 10)
        const address = yield* Effect.flip(runtime.exec(box, "true"))

        expect(copy.message).toBe("could not copy /a into tether-run: scp failed")
        expect(address.message).toBe("could not find the address of 2: it has none yet")
      })
    )
  )

  it.effect("seals a box by moving it to the sealed group and unseals it back, waiting for the change to apply", () =>
    withRuntime(
      Effect.fnUntraced(function* (runtime: Runtime["Service"], fake: Fake) {
        yield* started(runtime)
        yield* Ref.set(fake.lag, 1)
        yield* runtime.seal(box)
        const [sealed] = yield* named(fake, box)
        yield* runtime.unseal(box)
        const [open] = yield* named(fake, box)
        yield* Ref.set(fake.lag, 10)
        const stuck = yield* Effect.flip(runtime.seal(box))
        yield* Ref.set(fake.lag, 10)
        const reopened = yield* Effect.flip(runtime.unseal(box))

        expect([sealed?.group, open?.group]).toEqual(["sg-sealed", "sg-box"])
        expect(stuck.message).toBe(
          "could not take tether-run off the network: the security group has not applied the change yet"
        )
        expect(reopened.message).toBe(
          "could not put tether-run back on the network: the security group has not applied the change yet"
        )
      })
    )
  )
})
