import { Token } from "@tether/ward"
import { Array, Effect, Layer, Option, Record, Schema, Semaphore, String } from "effect"
import { type ExecResult, Runtime, SandboxError, type SandboxName, type Start } from "../Runtime.ts"
import { proxyLines, specLines } from "../Shell.ts"
import type { Spec } from "../Spec.ts"
import { Ec2, type Instance, instanceType } from "./Ec2.ts"

const Labels = Schema.Struct({ "tether-image": Schema.String, "tether-token": Token })

const withCloudInit = (command: string) => `if command -v cloud-init >/dev/null; then ${command}; fi`

export const bakeScript = (spec: Spec): string =>
  Array.join(
    [
      "set -euo pipefail",
      "export DEBIAN_FRONTEND=noninteractive",
      withCloudInit("cloud-init status --wait >/dev/null || true"),
      withCloudInit(
        "mkdir -p /etc/cloud/cloud.cfg.d && printf 'disable_root: false\\n' > /etc/cloud/cloud.cfg.d/99-tether.cfg"
      ),
      ...specLines(spec),
      "mkdir -p /work /home/box",
      withCloudInit("cloud-init clean --logs --machine-id")
    ],
    "\n"
  )

export const builderName = (image: string): string => `tether-build-${String.replaceAll(":", "-")(image)}`

const succeed = (action: string) => (result: ExecResult) =>
  result.exitCode === 0 ? Effect.void : Effect.fail(new SandboxError({ action, detail: String.trim(result.stderr) }))

const isUp = (instance: Instance) => instance.state === "running" || instance.state === "pending"

export const AwsRuntime = Layer.effect(
  Runtime,
  Effect.gen(function* () {
    const ec2 = yield* Ec2
    const { base, ward, size } = ec2.config
    const buildLock = yield* Semaphore.make(1)
    const type = instanceType(size)

    const named = (name: string) => Effect.map(ec2.instances(name), Array.head)

    const existing = Effect.fnUntraced(function* (name: string) {
      const found = yield* named(name)

      return yield* Effect.fromOption(found).pipe(
        Effect.mapError(() => new SandboxError({ action: `find ${name}`, detail: "no such box on EC2" }))
      )
    })

    const addressed = (id: string) =>
      ec2.instance(id).pipe(
        Effect.flatMap((found) =>
          Effect.fromOption(found.address).pipe(
            Effect.mapError(() => new SandboxError({ action: `find the address of ${id}`, detail: "it has none yet" }))
          )
        ),
        Effect.retry(ec2.patience)
      )

    const reachable = Effect.fnUntraced(function* (id: string, user: string) {
      yield* ec2.settle(id, "running")
      const host = yield* addressed(id)
      yield* ec2.ready(host, user)

      return host
    })

    const destroy = Effect.fnUntraced(function* (instance: Instance) {
      yield* ec2.power(instance.id, "terminate")
      yield* ec2.settle(instance.id, "terminated")
    })

    const removeAll = (name: string) =>
      Effect.flatMap(ec2.instances(name), (found) => Effect.forEach(found, destroy, { discard: true }))

    const bake = (spec: Spec, tag: string) =>
      Effect.acquireUseRelease(
        ec2.launch({ image: base.image, type, group: ec2.groups.build, tags: { Name: builderName(tag) } }),
        Effect.fnUntraced(function* (builder) {
          const host = yield* reachable(builder.id, base.user)
          const shell = base.user === "root" ? "bash -s" : "sudo bash -s"
          yield* Effect.flatMap(ec2.ssh(host, base.user, shell, Option.some(bakeScript(spec))), succeed(`build ${tag}`))

          return yield* ec2.capture(builder.id, tag)
        }),
        (builder) =>
          destroy(builder).pipe(
            Effect.catch((error) => Effect.logWarning(`could not remove the builder ${builder.id}: ${error.message}`))
          )
      )

    const image = Effect.fn("AwsRuntime.image")(function* (spec: Spec, tag: string) {
      return yield* Effect.gen(function* () {
        const found = yield* ec2.image(tag)

        if (Option.exists(found, (one) => one.state === "available")) return { built: false }
        yield* Option.match(found, { onNone: () => Effect.void, onSome: (stale) => ec2.discard(stale.id) })
        yield* removeAll(builderName(tag))
        yield* bake(spec, tag)

        return { built: true }
      }).pipe(Effect.withSpan("AwsRuntime.build"), Semaphore.withPermits(buildLock, 1))
    })

    const find = Effect.fn("AwsRuntime.find")(function* (name: SandboxName) {
      const found = yield* named(name)

      if (Option.isNone(found)) return Option.none()
      const labels = Schema.decodeUnknownOption(Labels)(found.value.tags)

      return Option.map(labels, (label) => ({
        image: label["tether-image"],
        token: label["tether-token"],
        running: isUp(found.value)
      }))
    })

    const start = Effect.fn("AwsRuntime.start")(function* (box: Start) {
      yield* removeAll(box.name)
      const found = yield* ec2.image(box.image)

      const ami = yield* Effect.fromOption(Option.filter(found, (one) => one.state === "available")).pipe(
        Effect.mapError(
          () => new SandboxError({ action: `find the image ${box.image}`, detail: "EC2 has no such image" })
        )
      )

      const instance = yield* ec2.launch({
        image: ami.id,
        type,
        group: ec2.groups.box,
        tags: { Name: box.name, "tether-image": box.image, "tether-token": box.token }
      })

      const host = yield* reachable(instance.id, "root")
      yield* Effect.flatMap(
        ec2.ssh(host, "root", "cat >> /etc/environment", Option.some(proxyLines(box.proxy, ward))),
        succeed(`point ${box.name} at the ward`)
      )
    })

    const resume = Effect.fn("AwsRuntime.resume")(function* (name: SandboxName) {
      const instance = yield* existing(name)

      if (instance.state === "stopping") yield* ec2.settle(instance.id, "stopped")

      if (!isUp(instance)) yield* ec2.power(instance.id, "start")
      yield* reachable(instance.id, "root")
    })

    const hostOf = Effect.fnUntraced(function* (name: SandboxName) {
      const instance = yield* existing(name)

      return yield* addressed(instance.id)
    })

    const exec = Effect.fn("AwsRuntime.exec")(function* (name: SandboxName, command: string) {
      const host = yield* hostOf(name)

      return yield* ec2.ssh(host, "root", "bash -s", Option.some(command))
    })

    const remove = Effect.fn("AwsRuntime.remove")(function* (name: SandboxName) {
      yield* removeAll(name)
    })

    const upload = Effect.fn("AwsRuntime.upload")(function* (name: SandboxName, from: string, to: string) {
      const host = yield* hostOf(name)
      yield* Effect.flatMap(ec2.copy(from, host, to), succeed(`copy ${from} into ${name}`))
    })

    const attach = Effect.fn("AwsRuntime.attach")(function* (name: SandboxName, command: ReadonlyArray<string>) {
      const host = yield* hostOf(name)

      return [...ec2.sshArgs(host, "root"), ...command]
    })

    const rename = Effect.fn("AwsRuntime.rename")(function* (from: SandboxName, to: SandboxName) {
      const instance = yield* existing(from)
      yield* ec2.retag(instance.id, Record.singleton("Name", to))
    })

    const settled = (name: SandboxName, host: string, open: boolean) =>
      ec2.ssh(host, "root", `timeout 3 bash -c '</dev/tcp/${ward.host}/${ward.port}'`, Option.none()).pipe(
        Effect.flatMap((result) =>
          (result.exitCode === 0) === open
            ? Effect.void
            : Effect.fail(
                new SandboxError({
                  action: open ? `put ${name} back on the network` : `take ${name} off the network`,
                  detail: "the security group has not applied the change yet"
                })
              )
        ),
        Effect.retry(ec2.patience)
      )

    const network = Effect.fnUntraced(function* (name: SandboxName, open: boolean) {
      const instance = yield* existing(name)
      yield* ec2.regroup(instance.id, open ? ec2.groups.box : ec2.groups.sealed)
      const host = yield* addressed(instance.id)
      yield* settled(name, host, open)
    })

    return Runtime.of({
      image,
      find,
      start,
      resume,
      exec,
      remove,
      upload,
      attach,
      rename,
      seal: (name) => network(name, false),
      unseal: (name) => network(name, true)
    })
  })
)
