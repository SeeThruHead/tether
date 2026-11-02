import { describe, expect, it } from "@effect/vitest"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { Agent } from "@tether/agent"
import { Credentials, EgressProxy, Limits } from "@tether/box"
import { Runtime, SandboxError } from "@tether/sandbox"
import { Git, Policy, Token, Ward, WardError } from "@tether/ward"
import { Effect, Layer, Option, Redacted, Ref, Schema, Stream, String } from "effect"
import { Boxes, placements, runEgress, secrets } from "./Boxes.ts"

type Start = Parameters<Runtime["Service"]["start"]>[0]

type Box = { readonly image: string; readonly token: Start["token"]; readonly running: boolean }

const encoder = new TextEncoder()

const pkt = (text: string) => `${String.padStart(4, "0")((text.length + 4).toString(16))}${text}`

const zero = "0000000000000000000000000000000000000000"

const head = "1111111111111111111111111111111111111111"

const pushTo = (ref: string) => ({
  host: "gitea.sthloc.vip",
  method: "POST",
  path: "/o/r/git-receive-pack",
  headers: {},
  body: encoder.encode(`${pkt(`${zero} ${head} ${ref}\0 report-status\n`)}0000`)
})

const machine = Effect.fnUntraced(function* (options: {
  readonly failing: string
  readonly existing?: string
  readonly wardDown?: boolean
}) {
  const calls = yield* Ref.make<ReadonlyArray<string>>([])
  const token = yield* Schema.decodeEffect(Token)("test-token-not-a-secret")
  const boxes = yield* Ref.make<ReadonlyMap<string, Box>>(
    new Map(options.existing === undefined ? [] : [[options.existing, { image: "old-image", token, running: false }]])
  )
  const note = (call: string) => Ref.update(calls, (all) => [...all, call])
  const runtime = Layer.succeed(
    Runtime,
    Runtime.of({
      image: (_, tag) => Effect.as(note(`image ${tag.length > 0}`), { built: false }),
      find: (name) => Effect.map(Ref.get(boxes), (all) => Option.fromNullishOr(all.get(name))),
      start: (box) =>
        String.startsWith(options.failing)(box.name)
          ? Effect.fail(new SandboxError({ action: `start ${box.name}`, detail: "no room" }))
          : Effect.andThen(
              note(`start ${box.name}`),
              Ref.update(
                boxes,
                (all) => new Map([...all, [box.name, { image: box.image, token: box.token, running: true }]])
              )
            ),
      resume: (name) => note(`resume ${name}`),
      exec: (name, command) => Effect.succeed({ exitCode: 0, stdout: `${name}: ${command}`, stderr: "" }),
      remove: (name) =>
        Effect.andThen(
          note(`remove ${name}`),
          Ref.update(boxes, (all) => new Map([...all].filter(([key]) => key !== name)))
        ),
      upload: (name, _from, to) => note(`upload ${name}:${to}`),
      attach: (name, command) => Effect.succeed(["attach", name, ...command]),
      seal: (name) => note(`seal ${name}`),
      unseal: (name) => note(`unseal ${name}`),
      rename: (from, to) =>
        Effect.andThen(
          note(`rename ${from} ${to}`),
          Ref.update(boxes, (all) => {
            const box = all.get(from)
            return box === undefined ? all : new Map([...[...all].filter(([key]) => key !== from), [to, box]])
          })
        )
    })
  )
  const ward = Layer.succeed(
    Ward,
    Ward.of({
      authority: "CA",
      decisions: Stream.empty,
      admit: (admission) =>
        options.wardDown === true
          ? Effect.fail(new WardError({ box: admission.box, cause: "no certificates" }))
          : Effect.as(
              note(`admit ${admission.box} ${admission.credentials.map((found) => found.hosts.join("+")).join(" ")}`),
              `http://${admission.token}@ward:1`
            )
    })
  )
  const agent = Layer.succeed(Agent, Agent.of({ daemon: "/daemon", ask: () => Effect.die("not in this test") }))
  const credentials = Credentials.fromRecord({
    [secrets.githubApi]: Redacted.make("token gh"),
    [secrets.githubGit]: Redacted.make("Basic gh"),
    [secrets.gitea]: Redacted.make("Basic gitea")
  })
  const limits = Layer.succeed(
    Limits,
    Limits.of({ apply: (name, limit) => note(`limit ${name} ${limit.cpus}/${limit.memoryGiB}`) })
  )

  return {
    calls,
    layer: (pool: number) =>
      Boxes.layer({ pool, limit: { cpus: 4, memoryGiB: 8 } }).pipe(
        Layer.provide(
          Layer.mergeAll(
            runtime,
            EgressProxy.ward.pipe(Layer.provide(ward)),
            agent,
            credentials,
            limits,
            BunCrypto.layer
          )
        )
      )
  }
})

describe("Boxes", () => {
  it.live("keeps a warm pool, hands a pooled box to a run by renaming it, and refills the pool", () =>
    Effect.gen(function* () {
      const { calls, layer } = yield* machine({ failing: "none" })
      const seen = yield* Effect.gen(function* () {
        const boxes = yield* Boxes
        yield* Effect.sleep("50 millis")
        const box = yield* boxes.open("tether-run-1")
        const again = yield* boxes.open("tether-run-1")
        const output = yield* box.exec("bun test")
        yield* boxes.close("tether-run-1")
        yield* Effect.sleep("50 millis")
        return { name: box.name, same: again.name === box.name, output: output.stdout }
      }).pipe(Effect.provide(layer(1)))
      const all = yield* Ref.get(calls)

      expect(seen).toEqual({ name: "tether-run-1", same: true, output: "tether-run-1: bun test" })
      expect(all).toContain("start tether-pool-0")
      expect(all).toContain("rename tether-pool-0 tether-run-1")
      expect(all).toContain("upload tether-pool-0:/usr/local/bin/pi-env")
      expect(all).toContain("remove tether-run-1")
      expect(all.filter((call) => call === "start tether-pool-0")).toHaveLength(2)
      expect(all).toContain("admit tether-pool-0 ")
      expect(all).toContain("admit tether-run-1 api.github.com github.com gitea.sthloc.vip")
      expect(all).toContain("limit tether-run-1 4/8")
      expect(
        placements({ cpus: 1, memoryGiB: 1 }).inRun.environment.egress.injections.map((injection) => injection.secret)
      ).toEqual(["github-api", "github-git", "gitea"])
    }).pipe(Effect.scoped)
  )

  it.live(
    "starts a box from scratch when the pool is empty, reattaches one that exists, and survives a pool that fails to warm",
    () =>
      Effect.gen(function* () {
        const { calls, layer } = yield* machine({ failing: "tether-pool" })
        const names = yield* Effect.gen(function* () {
          const boxes = yield* Boxes
          yield* Effect.sleep("50 millis")
          const first = yield* boxes.open("tether-run-2")
          yield* boxes.close("tether-run-2")
          const reopened = yield* boxes.open("tether-run-2")
          return [first.name, reopened.name]
        }).pipe(Effect.provide(layer(1)))
        const all = yield* Ref.get(calls)

        expect(names).toEqual(["tether-run-2", "tether-run-2"])
        expect(all.filter((call) => call === "start tether-run-2")).toHaveLength(2)
        expect(all.some((call) => String.startsWith("rename")(call))).toBe(false)
      }).pipe(Effect.scoped)
  )

  it.live("reports a box that cannot start as a SandboxError naming the box", () =>
    Effect.gen(function* () {
      const { layer } = yield* machine({ failing: "tether-run-3" })
      const error = yield* Effect.flip(
        Effect.gen(function* () {
          return yield* (yield* Boxes).open("tether-run-3")
        }).pipe(Effect.provide(layer(0)))
      )

      expect(error.message).toContain("no room")
    }).pipe(Effect.scoped)
  )

  it("lets a run push only to its own branch and tells it how when it does not", () => {
    const own = Policy.decide(runEgress.policy, pushTo(Git.branch("tether/run")), { branch: "tether/run" })
    const main = Policy.decide(runEgress.policy, pushTo(Git.branch("main")), { branch: "tether/run" })

    expect(own._tag).toBe("Allow")
    expect(main._tag === "Deny" ? main.message.instead : "").toContain("git push origin HEAD:tether/run")
  })

  it.live("reattaches a box that already exists instead of taking one from the pool", () =>
    Effect.gen(function* () {
      const { calls, layer } = yield* machine({ failing: "none", existing: "tether-run-4" })
      yield* Effect.gen(function* () {
        yield* Effect.sleep("50 millis")
        yield* (yield* Boxes).open("tether-run-4")
      }).pipe(Effect.provide(layer(1)))
      const all = yield* Ref.get(calls)

      expect(all).toContain("start tether-run-4")
      expect(all.some((call) => String.startsWith("rename")(call))).toBe(false)
    }).pipe(Effect.scoped)
  )

  it.live("names the box when the ward will not admit it", () =>
    Effect.gen(function* () {
      const { layer } = yield* machine({ failing: "none", wardDown: true })
      const error = yield* Effect.flip(
        Effect.gen(function* () {
          return yield* (yield* Boxes).open("tether-run-5")
        }).pipe(Effect.provide(layer(0)))
      )

      expect(error.message).toContain("admit tether-run-5 to the egress proxy")
    }).pipe(Effect.scoped)
  )
})
