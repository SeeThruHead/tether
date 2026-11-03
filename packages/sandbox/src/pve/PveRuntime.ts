import { Token } from "@tether/ward"
import { Array, Effect, Layer, Option, Record, Schema, Semaphore, String } from "effect"
import { type ExecResult, Runtime, SandboxError, type SandboxName, type Start } from "../Runtime.ts"
import type { Spec } from "../Spec.ts"
import { Pve, type Vm, quote } from "./Pve.ts"

const Labels = Schema.fromJsonString(Schema.Struct({ image: Schema.String, token: Token }))

const Rule = Schema.Struct({ pos: Schema.Int, comment: Schema.optional(Schema.String) })

const Upid = Schema.NullOr(Schema.String)

const Config = Schema.Struct({ description: Schema.optional(Schema.String) })

const wardRule = "ward"

const isTemplate = (found: Option.Option<Vm>) => Option.exists(found, (vm) => vm.template === 1)

export const templateName = (image: string): string => String.replaceAll(":", "-")(image)

const heredoc = ([path, content]: readonly [string, string]) =>
  `mkdir -p "$(dirname ${quote(path)})" && cat > ${quote(path)} <<'TETHER_FILE'\n${content}\nTETHER_FILE`

const installs = (spec: Spec): ReadonlyArray<string> =>
  Array.isReadonlyArrayNonEmpty(spec.packages)
    ? [
        `apt-get -o DPkg::Lock::Timeout=300 update -q && apt-get -o DPkg::Lock::Timeout=300 install -y -q --no-install-recommends ${Array.join(spec.packages, " ")}`
      ]
    : []

export const buildScript = (spec: Spec): string =>
  Array.join(
    [
      "set -euo pipefail",
      "export DEBIAN_FRONTEND=noninteractive",
      "cloud-init status --wait >/dev/null || true",
      "printf 'disable_root: false\\n' > /etc/cloud/cloud.cfg.d/99-tether.cfg",
      ...installs(spec),
      ...Array.map(Record.toEntries(spec.files), heredoc),
      ...spec.setup,
      ...Array.map(
        Record.toEntries(spec.env),
        ([name, value]) => `printf '%s\\n' ${quote(`${name}=${JSON.stringify(value)}`)} >> /etc/environment`
      ),
      "mkdir -p /work /home/box",
      "cloud-init clean --logs --machine-id"
    ],
    "\n"
  )

export const proxyLines = (proxy: string, ward: { readonly host: string; readonly port: number }): string => {
  const parsed = new URL(proxy)
  const url = `${parsed.protocol}//${parsed.username}:${parsed.password}@${ward.host}:${ward.port}`

  return Array.join(
    [
      ...Array.map(["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"], (name) => `${name}=${url}`),
      "NO_PROXY=localhost,127.0.0.1",
      ""
    ],
    "\n"
  )
}

const succeed = (action: string) => (result: ExecResult) =>
  result.exitCode === 0 ? Effect.void : Effect.fail(new SandboxError({ action, detail: String.trim(result.stderr) }))

export const PveRuntime = Layer.effect(
  Runtime,
  Effect.gen(function* () {
    const pve = yield* Pve
    const { node, pool, base, ward, source, ssh } = pve.config
    const allocation = yield* Semaphore.make(1)
    const buildLock = yield* Semaphore.make(1)
    const vmPath = (vmid: number, rest: string) => `/nodes/${node}/qemu/${vmid}${rest}`
    const keys = encodeURIComponent(ssh.publicKey)

    const existing = Effect.fnUntraced(function* (name: string) {
      const found = yield* pve.vm(name)
      return yield* Effect.fromOption(found).pipe(
        Effect.mapError(() => new SandboxError({ action: `find ${name}`, detail: "no such box on Proxmox" }))
      )
    })

    const power = Effect.fnUntraced(function* (vm: Vm, action: "start" | "stop" | "shutdown" | "reboot") {
      const upid = yield* pve.call("POST", vmPath(vm.vmid, `/status/${action}`), Upid)
      yield* pve.task(upid)
    })

    const reachable = Effect.fnUntraced(function* (vm: Vm, user: string) {
      const host = yield* pve.address(vm.vmid)
      yield* pve.ready(host, user)
      return host
    })

    const clone = (from: number, name: string, description: string) =>
      Semaphore.withPermits(
        allocation,
        1
      )(
        Effect.gen(function* () {
          const next = yield* pve.call("GET", "/cluster/nextid", Schema.String)
          const vmid = Number(next)
          const cloning = yield* pve.call("POST", vmPath(from, "/clone"), Upid, { newid: vmid, name, pool, full: 0 })
          yield* pve.task(cloning)
          yield* pve.call("PUT", vmPath(vmid, "/config"), Upid, {
            sshkeys: keys,
            ipconfig0: "ip=dhcp",
            tags: "tether",
            description
          })
          return { vmid, name, status: "stopped" }
        })
      )

    const destroy = Effect.fnUntraced(function* (vm: Vm) {
      yield* vm.status === "running" ? power(vm, "stop") : Effect.void
      const deleting = yield* pve.call("DELETE", vmPath(vm.vmid, "?purge=1&destroy-unreferenced-disks=1"), Upid)
      yield* pve.task(deleting)
    })

    const build = Effect.fnUntraced(function* (spec: Spec, name: string) {
      yield* Effect.flatMap(pve.vm(name), Option.match({ onNone: () => Effect.void, onSome: destroy }))
      const vm = yield* clone(base, name, "building")
      yield* power(vm, "start")
      const host = yield* reachable(vm, "debian")
      yield* Effect.flatMap(
        pve.ssh(host, "debian", "sudo bash -s", Option.some(buildScript(spec))),
        succeed(`build ${name}`)
      )
      yield* power(vm, "shutdown")
      const converting = yield* pve.call("POST", vmPath(vm.vmid, "/template"), Upid)
      yield* pve.task(converting)
    })

    const image = Effect.fn("PveRuntime.image")(function* (spec: Spec, tag: string) {
      const name = templateName(tag)

      return yield* Effect.gen(function* () {
        const found = yield* pve.vm(name)
        if (isTemplate(found)) return { built: false }
        yield* build(spec, name)
        return { built: true }
      }).pipe(Effect.withSpan("PveRuntime.build"), Semaphore.withPermits(buildLock, 1))
    })

    const find = Effect.fn("PveRuntime.find")(function* (name: SandboxName) {
      const found = yield* pve.vm(name)
      if (Option.isNone(found) || found.value.template === 1) return Option.none()
      const config = yield* pve.call("GET", vmPath(found.value.vmid, "/config"), Config)
      const labels = Option.flatMap(Option.fromNullishOr(config.description), Schema.decodeOption(Labels))

      return Option.map(labels, (label) => ({ ...label, running: found.value.status === "running" }))
    })

    const firewall = Effect.fnUntraced(function* (vmid: number) {
      yield* pve.call("PUT", vmPath(vmid, "/firewall/options"), Upid, {
        enable: 1,
        policy_in: "DROP",
        policy_out: "DROP",
        dhcp: 1
      })
      yield* pve.call("POST", vmPath(vmid, "/firewall/rules"), Upid, {
        type: "in",
        action: "ACCEPT",
        proto: "tcp",
        dport: "22",
        source,
        enable: 1,
        comment: "tether"
      })
      yield* pve.call("POST", vmPath(vmid, "/firewall/rules"), Upid, {
        type: "out",
        action: "ACCEPT",
        proto: "tcp",
        dest: ward.host,
        dport: `${ward.port}`,
        enable: 1,
        comment: wardRule
      })
    })

    const start = Effect.fn("PveRuntime.start")(function* (box: Start) {
      yield* Effect.flatMap(pve.vm(box.name), Option.match({ onNone: () => Effect.void, onSome: destroy }))
      const template = yield* existing(templateName(box.image))
      const labels = yield* Effect.orDie(Schema.encodeEffect(Labels)({ image: box.image, token: box.token }))
      const vm = yield* clone(template.vmid, box.name, labels)
      yield* firewall(vm.vmid)
      yield* power(vm, "start")
      const host = yield* reachable(vm, "root")
      yield* Effect.flatMap(
        pve.ssh(host, "root", "cat >> /etc/environment", Option.some(proxyLines(box.proxy, ward))),
        succeed(`point ${box.name} at the ward`)
      )
    })

    const resume = Effect.fn("PveRuntime.resume")(function* (name: SandboxName) {
      const vm = yield* existing(name)
      yield* power(vm, "start")
      yield* reachable(vm, "root")
    })

    const hostOf = Effect.fnUntraced(function* (name: SandboxName) {
      return yield* pve.address((yield* existing(name)).vmid)
    })

    const exec = Effect.fn("PveRuntime.exec")(function* (name: SandboxName, command: string) {
      const host = yield* hostOf(name)
      return yield* pve.ssh(host, "root", "bash -s", Option.some(command))
    })

    const remove = Effect.fn("PveRuntime.remove")(function* (name: SandboxName) {
      yield* Effect.flatMap(pve.vm(name), Option.match({ onNone: () => Effect.void, onSome: destroy }))
    })

    const upload = Effect.fn("PveRuntime.upload")(function* (name: SandboxName, from: string, to: string) {
      const host = yield* hostOf(name)
      yield* Effect.flatMap(pve.copy(from, host, to), succeed(`copy ${from} into ${name}`))
    })

    const attach = Effect.fn("PveRuntime.attach")(function* (name: SandboxName, command: ReadonlyArray<string>) {
      const host = yield* hostOf(name)
      return [...pve.sshArgs(host, "root"), ...command]
    })

    const rename = Effect.fn("PveRuntime.rename")(function* (from: SandboxName, to: SandboxName) {
      yield* pve.call("PUT", vmPath((yield* existing(from)).vmid, "/config"), Upid, { name: to })
    })

    const wardSwitch = Effect.fnUntraced(function* (name: SandboxName, enable: 0 | 1) {
      const { vmid } = yield* existing(name)
      const rules = yield* pve.call("GET", vmPath(vmid, "/firewall/rules"), Schema.Array(Rule))
      const rule = yield* Effect.fromOption(Array.findFirst(rules, (found) => found.comment === wardRule)).pipe(
        Effect.mapError(() => new SandboxError({ action: `find ${name}'s ward rule`, detail: "it has none" }))
      )
      yield* pve.call("PUT", vmPath(vmid, `/firewall/rules/${rule.pos}`), Upid, { enable })
      const host = yield* pve.address(vmid)
      yield* settled(name, host, enable === 1)
    })

    const settled = (name: SandboxName, host: string, open: boolean) =>
      pve.ssh(host, "root", `timeout 3 bash -c '</dev/tcp/${ward.host}/${ward.port}'`, Option.none()).pipe(
        Effect.flatMap((result) =>
          (result.exitCode === 0) === open
            ? Effect.void
            : Effect.fail(
                new SandboxError({
                  action: open ? `put ${name} back on the network` : `take ${name} off the network`,
                  detail: "the firewall has not applied the change yet"
                })
              )
        ),
        Effect.retry(pve.patience)
      )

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
      seal: (name) => wardSwitch(name, 0),
      unseal: (name) => wardSwitch(name, 1)
    })
  })
)
