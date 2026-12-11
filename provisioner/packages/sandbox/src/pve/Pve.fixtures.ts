import { Array, Effect, Layer, Option, Predicate, Redacted, Ref, Schedule, Schema, String } from "effect"
import { SandboxError } from "../Runtime.ts"
import { Pve, type PveConfig } from "./Pve.ts"

export type FakeRule = { readonly pos: number; readonly comment: string; readonly enable: number }

export type FakeVm = {
  readonly vmid: number
  readonly name: string
  readonly status: string
  readonly template: number
  readonly description: string
  readonly cores: number
  readonly memory: number
  readonly rules: ReadonlyArray<FakeRule>
}

export type FakeSsh = {
  readonly host: string
  readonly user: string
  readonly remote: string
  readonly stdin: string
}

export const fakeConfig: PveConfig = {
  api: "https://pve.test/api2/json",
  node: "pve1",
  tokenId: "tether@pve!tether",
  token: Redacted.make("secret"),
  ca: "CA",
  pool: "tether",
  base: 9000,
  ward: { host: "192.168.0.29", port: 7701 },
  source: "192.168.0.29",
  ssh: { binary: "ssh", scp: "scp", key: "/key", publicKey: "ssh-ed25519 AAAA tether" },
  wait: { tries: 3, every: "1 millis" }
}

const base: FakeVm = {
  vmid: 9000,
  name: "tether-base",
  status: "stopped",
  template: 1,
  description: "",
  cores: 2,
  memory: 2048,
  rules: []
}

const route = /^\/nodes\/pve1\/qemu\/(\d+)(.*)$/

const text = (value: unknown, fallback: string): string => (Predicate.isString(value) ? value : fallback)

const count = (value: unknown, fallback: number): number => (Predicate.isNumber(value) ? value : fallback)

const statusOf = (action: string) => (action === "start" || action === "reboot" ? "running" : "stopped")

const hostOf = (vmid: number) => `10.0.0.${vmid}`

const failing = (action: string) => Effect.fail(new SandboxError({ action, detail: "refused by the fake" }))

export const fakePve = Effect.gen(function* () {
  const vms = yield* Ref.make<ReadonlyArray<FakeVm>>([base])
  const calls = yield* Ref.make<ReadonlyArray<string>>([])
  const shells = yield* Ref.make<ReadonlyArray<FakeSsh>>([])
  const copies = yield* Ref.make<ReadonlyArray<string>>([])
  const failures = yield* Ref.make<ReadonlyArray<string>>([])
  const lag = yield* Ref.make(0)
  const nextid = yield* Ref.make(100)

  const update = (vmid: number, change: (vm: FakeVm) => FakeVm) =>
    Ref.update(vms, (all) => Array.map(all, (vm) => (vm.vmid === vmid ? change(vm) : vm)))

  const byId = (vmid: number) => Effect.map(Ref.get(vms), (all) => Array.findFirst(all, (vm) => vm.vmid === vmid))

  const fails = (what: string) => Effect.map(Ref.get(failures), Array.contains(what))

  const qemu = Effect.fnUntraced(function* (
    method: string,
    vmid: number,
    rest: string,
    body: Readonly<Record<string, unknown>>
  ) {
    const known = yield* byId(vmid)

    const vm = yield* Effect.fromOption(known).pipe(
      Effect.mapError(() => new SandboxError({ action: `${method} ${vmid}`, detail: "no such VM" }))
    )

    if (method === "POST" && rest === "/clone") {
      const newid = count(body["newid"], 0)
      yield* Ref.update(vms, (all) => [
        ...all,
        { ...vm, vmid: newid, name: text(body["name"], ""), template: 0, status: "stopped", rules: [] }
      ])

      return "UPID:clone"
    }

    if (method === "PUT" && rest === "/config") {
      yield* update(vmid, (found) => ({
        ...found,
        name: text(body["name"], found.name),
        description: text(body["description"], found.description),
        cores: count(body["cores"], found.cores),
        memory: count(body["memory"], found.memory)
      }))

      return null
    }

    if (method === "GET" && rest === "/config")
      return { description: vm.description, cores: vm.cores, memory: vm.memory }

    if (method === "POST" && String.startsWith("/status/")(rest)) {
      const action = String.replace("/status/", "")(rest)
      yield* update(vmid, (found) => ({ ...found, status: statusOf(action) }))

      return `UPID:${action}`
    }

    if (method === "POST" && rest === "/template") {
      yield* update(vmid, (found) => ({ ...found, template: 1 }))

      return null
    }

    if (method === "DELETE") {
      yield* Ref.update(
        vms,
        Array.filter((found: FakeVm) => found.vmid !== vmid)
      )

      return "UPID:destroy"
    }

    if (method === "GET" && rest === "/firewall/rules") return vm.rules

    if (method === "POST" && rest === "/firewall/rules") {
      yield* update(vmid, (found) => ({
        ...found,
        rules: [
          ...found.rules,
          { pos: found.rules.length, comment: text(body["comment"], ""), enable: count(body["enable"], 0) }
        ]
      }))

      return null
    }

    if (method === "PUT" && String.startsWith("/firewall/rules/")(rest)) {
      const pos = Number(String.replace("/firewall/rules/", "")(rest))
      yield* update(vmid, (found) => ({
        ...found,
        rules: Array.map(found.rules, (rule) =>
          rule.pos === pos ? { ...rule, enable: count(body["enable"], 0) } : rule
        )
      }))

      return null
    }

    return null
  })

  const respond = Effect.fnUntraced(function* (method: string, path: string, body: Readonly<Record<string, unknown>>) {
    if (path === "/cluster/nextid") return `${yield* Ref.getAndUpdate(nextid, (id) => id + 1)}`
    const matched = route.exec(path)

    if (matched === null) return null

    return yield* qemu(method, Number(matched[1]), matched[2] ?? "", body)
  })

  const wardOpen = (host: string) =>
    Effect.map(Ref.get(vms), (all) =>
      Array.findFirst(all, (vm) => hostOf(vm.vmid) === host).pipe(
        Option.flatMap((vm) => Array.findFirst(vm.rules, (rule) => rule.comment === "ward")),
        Option.exists((rule) => rule.enable === 1)
      )
    )

  const pve = Pve.of({
    config: fakeConfig,
    patience: { schedule: Schedule.recurs(3), times: 3 },
    call: Effect.fnUntraced(function* (method, path, schema, body) {
      yield* Ref.update(calls, (all) => [...all, `${method} ${path}`])

      if (yield* fails(`${method} ${path}`)) return yield* failing(`${method} ${path}`)
      const value = yield* respond(method, path, body ?? {})

      return yield* Schema.decodeUnknownEffect(schema)(value).pipe(
        Effect.mapError((error) => new SandboxError({ action: `decode ${path}`, detail: error.message }))
      )
    }),
    vm: (name) => Effect.map(Ref.get(vms), (all) => Array.findFirst(all, (vm) => vm.name === name)),
    task: (upid) => (upid === "UPID:fail" ? failing("finish a task") : Effect.void),
    address: (vmid) => Effect.succeed(hostOf(vmid)),
    ready: () => Effect.void,
    sshArgs: (host, user) => ["ssh", `${user}@${host}`],
    copy: Effect.fnUntraced(function* (from, host, to) {
      yield* Ref.update(copies, (all) => [...all, `${from} ${host}:${to}`])
      const exitCode = (yield* fails("copy")) ? 1 : 0

      return { exitCode, stdout: "", stderr: exitCode === 0 ? "" : "scp failed" }
    }),
    ssh: Effect.fnUntraced(function* (host, user, remote, stdin) {
      yield* Ref.update(shells, (all) => [...all, { host, user, remote, stdin: Option.getOrElse(stdin, () => "") }])

      if (String.includes("/dev/tcp/")(remote)) {
        const behind = yield* Ref.getAndUpdate(lag, (left) => Math.max(0, left - 1))
        const open = yield* wardOpen(host)

        return { exitCode: (behind > 0 ? !open : open) ? 0 : 1, stdout: "", stderr: "" }
      }

      const failed = yield* fails(remote)

      return { exitCode: failed ? 1 : 0, stdout: `ran ${remote}`, stderr: failed ? "it broke" : "" }
    })
  })

  return { pve, layer: Layer.succeed(Pve, pve), vms, calls, shells, copies, failures, lag }
})
