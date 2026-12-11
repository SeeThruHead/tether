import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Option, Ref, Schema, String } from "effect"
import { HttpBody, HttpClient, HttpClientResponse } from "effect/http"
import { fakeConfig } from "./Pve.fixtures.ts"
import { Pve, type PveConfig, quote } from "./Pve.ts"

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const fakeApi = Effect.gen(function* () {
  const seen = yield* Ref.make<ReadonlyArray<string>>([])
  const polls = yield* Ref.make(0)

  const answer = Effect.fnUntraced(function* (method: string, url: URL, body: string) {
    const path = String.replace("/api2/json", "")(decodeURIComponent(url.pathname))
    const poll = yield* Ref.getAndUpdate(polls, (count) => count + 1)

    if (path === "/nodes/pve1/qemu") return json(200, { data: [{ vmid: 101, name: "tether-run", status: "running" }] })

    if (String.endsWith("/UPID:slow/status")(path))
      return json(200, { data: poll % 2 === 0 ? { status: "running" } : { status: "stopped", exitstatus: "OK" } })

    if (String.includes("/UPID:bad/status")(path))
      return json(200, { data: { status: "stopped", exitstatus: "disk full" } })

    if (String.includes("/UPID:lost/status")(path)) return json(200, { data: { status: "stopped" } })

    if (String.endsWith("/agent/network-get-interfaces")(path))
      return json(200, {
        data: {
          result:
            poll % 2 === 0
              ? [{ name: "lo", "ip-addresses": [{ "ip-address-type": "ipv4", "ip-address": "127.0.0.1" }] }]
              : [
                  { name: "lo" },
                  { name: "ens19" },
                  {
                    name: "ens18",
                    "ip-addresses": [
                      { "ip-address-type": "ipv6", "ip-address": "fe80::1" },
                      { "ip-address-type": "ipv4", "ip-address": "192.168.0.142" }
                    ]
                  }
                ]
        }
      })

    if (path === "/broken") return json(500, { data: null })

    return json(200, { data: `${method} ${body}` })
  })

  const client = HttpClient.make(
    Effect.fnUntraced(function* (request, url) {
      const body = request.body instanceof HttpBody.Uint8Array ? new TextDecoder().decode(request.body.body) : ""
      yield* Ref.update(seen, (all) => [
        ...all,
        `${request.method} ${url.pathname} ${request.headers["authorization"]}`
      ])
      const response = yield* answer(request.method, url, body)

      return HttpClientResponse.fromWeb(request, response)
    })
  )

  return { seen, layer: Layer.succeed(HttpClient.HttpClient, client) }
})

const withPve = Effect.fnUntraced(function* <A, E>(
  config: PveConfig,
  body: (pve: Pve["Service"]) => Effect.Effect<A, E>
) {
  const api = yield* fakeApi

  const result = yield* Effect.flatMap(Effect.service(Pve), body).pipe(
    Effect.provide(Pve.layer(config).pipe(Layer.provide(Layer.mergeAll(api.layer, BunServices.layer))))
  )

  return { result, seen: yield* Ref.get(api.seen) }
})

const shell = (binary: string): PveConfig => ({ ...fakeConfig, ssh: { ...fakeConfig.ssh, binary, scp: binary } })

describe("Pve", () => {
  it("quotes text for a remote shell", () => {
    expect(quote("it's")).toBe(`'it'\\''s'`)
  })

  it.live("calls the API with tether's token and decodes the data it answers with", () =>
    Effect.gen(function* () {
      const { result, seen } = yield* withPve(fakeConfig, (pve) =>
        Effect.all([
          pve.call("PUT", "/nodes/pve1/qemu/101/config", Schema.String, { cores: 2 }),
          pve.call("GET", "/cluster/nextid", Schema.String),
          pve.vm("tether-run"),
          pve.vm("nobody")
        ])
      )

      expect(result).toEqual([
        'PUT {"cores":2}',
        "GET ",
        Option.some({ vmid: 101, name: "tether-run", status: "running" }),
        Option.none()
      ])
      expect(seen[0]).toBe("PUT /api2/json/nodes/pve1/qemu/101/config PVEAPIToken=tether@pve!tether=secret")
    })
  )

  it.live("reports a call Proxmox refuses", () =>
    Effect.gen(function* () {
      const { result } = yield* withPve(fakeConfig, (pve) => Effect.flip(pve.call("GET", "/broken", Schema.String)))

      expect(result.message).toContain("could not GET /broken on Proxmox")
    })
  )

  it.live("waits for a task to finish, and reports one that failed or ended without a status", () =>
    Effect.gen(function* () {
      const { result } = yield* withPve(fakeConfig, (pve) =>
        Effect.all([
          pve.task(null),
          pve.task("UPID:slow"),
          Effect.flip(pve.task("UPID:bad")),
          Effect.flip(pve.task("UPID:lost"))
        ])
      )

      expect(result[2].message).toBe("could not finish UPID:bad: disk full")
      expect(result[3].message).toBe("could not finish UPID:lost: no status")
    })
  )

  it.live("waits for a VM's IPv4 address, ignoring loopback and IPv6", () =>
    Effect.gen(function* () {
      const { result } = yield* withPve(fakeConfig, (pve) => pve.address(101))

      expect(result).toBe("192.168.0.142")
    })
  )

  it.live("runs SSH and scp with tether's key and no host key prompts", () =>
    Effect.gen(function* () {
      const { result } = yield* withPve(shell("echo"), (pve) =>
        Effect.all([pve.ssh("10.0.0.5", "root", "bash -s", Option.some("true")), pve.copy("/a", "10.0.0.5", "/b")])
      )

      expect(String.trim(result[0].stdout)).toBe(
        "-i /key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ConnectTimeout=5 -o BatchMode=yes root@10.0.0.5 bash -s"
      )
      expect(String.trim(result[1].stdout)).toContain("/a root@10.0.0.5:/b")
    })
  )

  it.live("waits until a VM answers over SSH, and names the argv that talks to it", () =>
    Effect.gen(function* () {
      const ready = yield* withPve(shell("true"), (pve) =>
        Effect.map(pve.ready("10.0.0.5", "root"), () => pve.sshArgs("10.0.0.5", "root"))
      )

      const silent = yield* withPve(shell("false"), (pve) => Effect.flip(pve.ready("10.0.0.5", "root")))

      expect(ready.result[0]).toBe("true")
      expect(ready.result.at(-1)).toBe("root@10.0.0.5")
      expect(silent.result.message).toContain("could not reach 10.0.0.5 over SSH")
    })
  )
})
