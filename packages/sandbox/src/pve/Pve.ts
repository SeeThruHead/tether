import { Array, Context, Duration, Effect, Layer, Option, Redacted, Schedule, Schema, String } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import type { ChildProcessSpawner } from "effect/process"
import { cli } from "../docker/DockerRuntime.ts"
import { type ExecResult, SandboxError } from "../Runtime.ts"

export type PveConfig = {
  readonly api: string
  readonly node: string
  readonly tokenId: string
  readonly token: Redacted.Redacted
  readonly ca: string
  readonly pool: string
  readonly base: number
  readonly ward: { readonly host: string; readonly port: number }
  readonly source: string
  readonly ssh: { readonly binary: string; readonly scp: string; readonly key: string; readonly publicKey: string }
  readonly wait: { readonly tries: number; readonly every: Duration.Input }
}

export const Vm = Schema.Struct({
  vmid: Schema.Int,
  name: Schema.optional(Schema.String),
  status: Schema.String,
  template: Schema.optional(Schema.Int)
})
export type Vm = typeof Vm.Type

const Task = Schema.Struct({ status: Schema.String, exitstatus: Schema.optional(Schema.String) })

const Address = Schema.Struct({ "ip-address-type": Schema.String, "ip-address": Schema.String })
type Address = typeof Address.Type

const Interface = Schema.Struct({ name: Schema.String, "ip-addresses": Schema.optional(Schema.Array(Address)) })
type Interface = typeof Interface.Type

const Interfaces = Schema.Struct({ result: Schema.Array(Interface) })

export type Method = "GET" | "POST" | "PUT" | "DELETE"

export const quote = (text: string): string => `'${String.replaceAll("'", "'\\''")(text)}'`

const sshOptions = (key: string): ReadonlyArray<string> => [
  "-i",
  key,
  "-o",
  "StrictHostKeyChecking=no",
  "-o",
  "UserKnownHostsFile=/dev/null",
  "-o",
  "LogLevel=ERROR",
  "-o",
  "ConnectTimeout=5",
  "-o",
  "BatchMode=yes"
]

const addressesOf = (found: Interface): ReadonlyArray<Address> =>
  found.name === "lo" ? [] : (found["ip-addresses"] ?? [])

const ipv4 = (interfaces: ReadonlyArray<Interface>): Option.Option<string> =>
  Array.findFirst(Array.flatMap(interfaces, addressesOf), (address) => address["ip-address-type"] === "ipv4").pipe(
    Option.map((address) => address["ip-address"])
  )

const notYet = (action: string, detail: string) => new SandboxError({ action, detail })

export class Pve extends Context.Service<
  Pve,
  {
    readonly config: PveConfig
    readonly patience: { readonly schedule: Schedule.Schedule<number>; readonly times: number }
    call<A, I>(
      method: Method,
      path: string,
      schema: Schema.Codec<A, I>,
      body?: Readonly<Record<string, unknown>>
    ): Effect.Effect<A, SandboxError>
    vm(name: string): Effect.Effect<Option.Option<Vm>, SandboxError>
    task(upid: string | null): Effect.Effect<void, SandboxError>
    address(vmid: number): Effect.Effect<string, SandboxError>
    ssh(
      address: string,
      user: string,
      remote: string,
      stdin: Option.Option<string>
    ): Effect.Effect<ExecResult, SandboxError>
    ready(address: string, user: string): Effect.Effect<void, SandboxError>
    sshArgs(address: string, user: string): ReadonlyArray<string>
    copy(from: string, address: string, to: string): Effect.Effect<ExecResult, SandboxError>
  }
>()("tether/sandbox/Pve") {
  static readonly layer = (config: PveConfig) =>
    Layer.effect(
      Pve,
      Effect.gen(function* () {
        const client = (yield* HttpClient.HttpClient).pipe(
          HttpClient.mapRequest(HttpClientRequest.prependUrl(config.api)),
          HttpClient.mapRequest(
            HttpClientRequest.setHeader(
              "authorization",
              `PVEAPIToken=${config.tokenId}=${Redacted.value(config.token)}`
            )
          ),
          HttpClient.filterStatusOk
        )
        const init: BunFetchRequestInit = { tls: { ca: config.ca } }
        const ssh = yield* cli(config.ssh.binary)
        const scp = yield* cli(config.ssh.scp)
        const patience = { schedule: Schedule.spaced(config.wait.every), times: config.wait.tries }

        const call = <A, I>(
          method: Method,
          path: string,
          schema: Schema.Codec<A, I>,
          body?: Readonly<Record<string, unknown>>
        ): Effect.Effect<A, SandboxError> =>
          client
            .execute(
              body === undefined
                ? HttpClientRequest.make(method)(path)
                : HttpClientRequest.make(method)(path).pipe(HttpClientRequest.bodyJsonUnsafe(body))
            )
            .pipe(
              Effect.flatMap(HttpClientResponse.schemaBodyJson(Schema.Struct({ data: schema }))),
              Effect.map((response) => response.data),
              Effect.provideService(FetchHttpClient.RequestInit, init),
              Effect.mapError(
                (cause) => new SandboxError({ action: `${method} ${path} on Proxmox`, detail: cause.message })
              )
            )

        const vm = (name: string) =>
          Effect.map(call("GET", `/nodes/${config.node}/qemu`, Schema.Array(Vm)), (all) =>
            Array.findFirst(all, (found) => found.name === name)
          )

        const task = (upid: string | null) =>
          upid === null
            ? Effect.void
            : call("GET", `/nodes/${config.node}/tasks/${encodeURIComponent(upid)}/status`, Task).pipe(
                Effect.filterOrFail(
                  (found) => found.status === "stopped",
                  () => notYet("wait for a task", upid)
                ),
                Effect.retry(patience),
                Effect.flatMap((found) =>
                  found.exitstatus === "OK"
                    ? Effect.void
                    : Effect.fail(
                        new SandboxError({ action: `finish ${upid}`, detail: found.exitstatus ?? "no status" })
                      )
                )
              )

        const address = (vmid: number) =>
          call("GET", `/nodes/${config.node}/qemu/${vmid}/agent/network-get-interfaces`, Interfaces).pipe(
            Effect.flatMap((interfaces) =>
              Effect.fromOption(ipv4(interfaces.result)).pipe(
                Effect.mapError(() => notYet(`find the address of VM ${vmid}`, "it has no IPv4 address yet"))
              )
            ),
            Effect.retry(patience)
          )

        const sshArgs = (host: string, user: string) => [
          config.ssh.binary,
          ...sshOptions(config.ssh.key),
          `${user}@${host}`
        ]

        const run = (host: string, user: string, remote: string, stdin: Option.Option<string>) =>
          ssh([...Array.drop(sshArgs(host, user), 1), remote], stdin)

        const ready = (host: string, user: string) =>
          run(host, user, "true", Option.none()).pipe(
            Effect.flatMap((result) =>
              result.exitCode === 0 ? Effect.void : Effect.fail(notYet(`reach ${host} over SSH`, result.stderr))
            ),
            Effect.retry(patience)
          )

        return Pve.of({
          config,
          patience,
          call,
          vm,
          task,
          address,
          ssh: run,
          ready,
          sshArgs,
          copy: (from, host, to) => scp([...sshOptions(config.ssh.key), from, `root@${host}:${to}`], Option.none())
        })
      })
    )
}

export type PveServices = HttpClient.HttpClient | ChildProcessSpawner.ChildProcessSpawner
