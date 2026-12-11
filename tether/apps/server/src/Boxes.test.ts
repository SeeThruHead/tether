import { describe, expect, it } from "@effect/vitest"
import { Agent } from "@tether/agent"
import { type BoxName, BoxesClient, type ClaimRequest, ProvisionerError } from "@tether/provisioner-client"
import { Git, Policy, Ward, WardError } from "@tether/ward"
import { Effect, FileSystem, Layer, PlatformError, Redacted, Ref, Stream, String } from "effect"
import { Boxes, injections, runPolicy, secrets } from "./Boxes.ts"
import { Credentials } from "./Credentials.ts"

type Stored = { readonly image: string; readonly token: string; readonly running: boolean }

const encoder = new TextEncoder()

const pkt = (text: string) => `${String.padStart(4, "0")((text.length + 4).toString(16))}${text}`

const zero = "0000000000000000000000000000000000000000"

const head = "1111111111111111111111111111111111111111"

const token = "test-token-not-a-secret"

const pushTo = (ref: string) => ({
  host: "gitea.sthloc.vip",
  method: "POST",
  path: "/o/r/git-receive-pack",
  headers: {},
  body: encoder.encode(`${pkt(`${zero} ${head} ${ref}\0 report-status\n`)}0000`)
})

const daemonMissing = PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method: "readFile" })

const machine = Effect.fnUntraced(function* (options: {
  readonly failing: string
  readonly existing?: string
  readonly wardDown?: boolean
  readonly noDaemon?: boolean
}) {
  const calls = yield* Ref.make<ReadonlyArray<string>>([])

  const boxes = yield* Ref.make<ReadonlyMap<string, Stored>>(
    new Map(options.existing === undefined ? [] : [[options.existing, { image: "old", token, running: false }]])
  )

  const note = (call: string) => Ref.update(calls, (all) => [...all, call])

  const claim = (request: ClaimRequest) =>
    String.startsWith(options.failing)(request.name)
      ? Effect.fail(new ProvisionerError({ action: `start ${request.name}`, detail: "no room" }))
      : Effect.gen(function* () {
          const found = (yield* Ref.get(boxes)).get(request.name)
          yield* note(found === undefined ? `start ${request.name}` : `reattach ${request.name}`)
          yield* note(
            `size ${request.name} ${request.size?.cpus}/${request.size?.memoryGiB} ${request.proxy.authority}`
          )
          yield* Ref.update(boxes, (all) => new Map([...all, [request.name, { image: "img", token, running: true }]]))

          return { name: request.name, image: "img", token, reused: { image: true, box: found !== undefined } }
        })

  const rename = (from: BoxName, to: BoxName) =>
    Effect.andThen(
      note(`rename ${from} ${to}`),
      Ref.update(boxes, (all) => {
        const box = all.get(from)

        return box === undefined ? all : new Map([...[...all].filter(([key]) => key !== from), [to, box]])
      })
    )

  const client = Layer.succeed(
    BoxesClient,
    BoxesClient.of({
      claim,
      find: (name) =>
        Effect.map(Ref.get(boxes), (all) => {
          const box = all.get(name)

          return box === undefined ? null : { name, ...box }
        }),
      exec: (name, command) => Effect.succeed({ exitCode: 0, stdout: `${name}: ${command}`, stderr: "" }),
      upload: (name, path, content, executable) =>
        note(`upload ${name}:${path} ${content.length}${executable ? " executable" : ""}`),
      download: () => Effect.succeed(null),
      resume: (name) => note(`resume ${name}`),
      seal: (name) => note(`seal ${name}`),
      unseal: (name) => note(`unseal ${name}`),
      rename,
      release: (name) =>
        Effect.andThen(
          note(`release ${name}`),
          Ref.update(boxes, (all) => new Map([...all].filter(([key]) => key !== name)))
        ),
      attach: (name, command) => Effect.succeed(["attach", name, ...command])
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
    [secrets.gitea]: Redacted.make("Basic gitea"),
    [secrets.anthropic]: Redacted.make("sk-ant-oat01-abc")
  })

  const files = FileSystem.layerNoop({
    readFile: () => (options.noDaemon === true ? Effect.fail(daemonMissing) : Effect.succeed(new Uint8Array(3)))
  })

  return {
    calls,
    layer: (pool: number) =>
      Boxes.layer({ pool, limit: { cpus: 4, memoryGiB: 8 }, proxy: { host: "tether-gate", port: 7701 } }).pipe(
        Layer.provide(Layer.mergeAll(client, ward, agent, credentials, files))
      )
  }
})

const opening = (name: string) => Effect.flatMap(Effect.service(Boxes), (boxes) => boxes.open(name))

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
        const argv = yield* box.attach(["pi-env"])
        yield* box.seal
        yield* box.unseal
        yield* boxes.close("tether-run-1")
        yield* Effect.sleep("50 millis")

        return { name: box.name, same: again.name === box.name, output: output.stdout, argv }
      }).pipe(Effect.provide(layer(1)))

      const all = yield* Ref.get(calls)

      expect(seen).toEqual({
        name: "tether-run-1",
        same: true,
        output: "tether-run-1: bun test",
        argv: ["attach", "tether-run-1", "pi-env"]
      })
      expect(all).toContain("start tether-pool-0")
      expect(all).toContain("rename tether-pool-0 tether-run-1")
      expect(all).toContain("reattach tether-run-1")
      expect(all).toContain("upload tether-pool-0:/home/box/pi-env 3 executable")
      expect(all).toContain("seal tether-run-1")
      expect(all).toContain("unseal tether-run-1")
      expect(all).toContain("release tether-run-1")
      expect(all.filter((call) => call === "start tether-pool-0")).toHaveLength(2)
      expect(all).toContain("admit tether-pool-0 ")
      expect(all).toContain("admit tether-run-1 api.github.com github.com gitea.sthloc.vip")
      expect(all).toContain("size tether-run-1 4/8 CA")
      expect(injections.map((injection) => injection.secret)).toEqual(["github-api", "github-git", "gitea"])
    }).pipe(Effect.scoped)
  )

  it.live("admits a run's box with the model for a Claude Code step, with only the model when sealed, then back", () =>
    Effect.gen(function* () {
      const { calls, layer } = yield* machine({ failing: "tether-pool" })

      const seen = yield* Effect.gen(function* () {
        const box = yield* opening("tether-run-3")
        yield* box.admitAs("with model")
        const widened = yield* box.level
        yield* box.admitAs("model only")
        yield* box.admitAs("run")
        const auth = yield* box.claudeAuth
        yield* box.upload("/home/box/.tether-session", new Uint8Array(2))
        const read = yield* box.download("/home/box/claude/s.jsonl")

        return { widened, level: yield* box.level, auth, read }
      }).pipe(Effect.provide(layer(0)))

      const admitted = (yield* Ref.get(calls)).filter((call) => String.startsWith("admit tether-run-3")(call))

      expect(seen).toEqual({ widened: "with model", level: "run", auth: "subscription", read: null })
      expect(admitted).toEqual([
        "admit tether-run-3 api.github.com github.com gitea.sthloc.vip",
        "admit tether-run-3 api.github.com github.com gitea.sthloc.vip api.anthropic.com",
        "admit tether-run-3 api.anthropic.com",
        "admit tether-run-3 api.github.com github.com gitea.sthloc.vip"
      ])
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

  it.live("reports a box that cannot start, naming the box", () =>
    Effect.gen(function* () {
      const { layer } = yield* machine({ failing: "tether-run-3" })
      const error = yield* Effect.flip(opening("tether-run-3").pipe(Effect.provide(layer(0))))

      expect(error.message).toBe("could not start tether-run-3: no room")
    }).pipe(Effect.scoped)
  )

  it("lets a run push only to its own branch and tells it how when it does not", () => {
    const own = Policy.decide(runPolicy, pushTo(Git.branch("tether/run")), { branch: "tether/run" })
    const main = Policy.decide(runPolicy, pushTo(Git.branch("main")), { branch: "tether/run" })

    expect(own._tag).toBe("Allow")
    expect(Policy.Verdict.$is("Deny")(main) ? main.message.instead : "").toContain("git push origin HEAD:tether/run")
  })

  it.live("reattaches a box that already exists instead of taking one from the pool", () =>
    Effect.gen(function* () {
      const { calls, layer } = yield* machine({ failing: "none", existing: "tether-run-4" })
      yield* Effect.gen(function* () {
        yield* Effect.sleep("50 millis")
        yield* opening("tether-run-4")
      }).pipe(Effect.provide(layer(1)))
      const all = yield* Ref.get(calls)

      expect(all).toContain("reattach tether-run-4")
      expect(all.some((call) => String.startsWith("rename")(call))).toBe(false)
    }).pipe(Effect.scoped)
  )

  it.live("names the box when the ward will not admit it, and says when the agent's daemon is missing", () =>
    Effect.gen(function* () {
      const ward = yield* machine({ failing: "none", wardDown: true })
      const refused = yield* Effect.flip(opening("tether-run-5").pipe(Effect.provide(ward.layer(0))))
      const daemon = yield* machine({ failing: "none", noDaemon: true })
      const missing = yield* Effect.flip(opening("tether-run-6").pipe(Effect.provide(daemon.layer(0))))

      expect(refused.message).toContain("could not admit tether-run-5 to the ward")
      expect(missing.message).toContain("could not read the agent's daemon")
    }).pipe(Effect.scoped)
  )
})
