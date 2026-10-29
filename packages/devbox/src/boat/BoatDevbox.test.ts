import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Layer, Option, Ref, String as Str } from "effect"
import { TestClock, TestCrypto } from "effect/testing"
import { Devbox } from "../Devbox.ts"
import { BoxId, BoxName, SshPublicKey } from "../Ids.ts"
import { BoatApi } from "./BoatApi.ts"
import { type BoatState } from "./BoatApi.ts"
import { boxOf, makeBoatDevbox } from "./BoatDevbox.ts"
import { BoatSim, type SimState, simulatedBoat } from "./BoatSimulator.fixtures.ts"

const timings = { pollEvery: Duration.seconds(1), startWithin: Duration.seconds(30), stopWithin: Duration.seconds(30) }

const TestDevbox = makeBoatDevbox(timings).pipe(
  Layer.provide(BoatApi.layerNoDeps),
  Layer.provide(TestCrypto.layer(1).pipe(Layer.provide(BunServices.layer))),
  Layer.provideMerge(simulatedBoat)
)

const settle = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const fiber = yield* Effect.forkChild(effect)
  yield* TestClock.adjust("2 minutes")

  return yield* Fiber.join(fiber)
})

const withSim = Effect.fnUntraced(function* (change: (state: SimState) => SimState) {
  const sim = yield* BoatSim
  yield* Ref.update(sim, change)
})

const requests = Effect.gen(function* () {
  return (yield* Ref.get(yield* BoatSim)).requests
})

const sentTo = (suffix: string) =>
  requests.pipe(Effect.map((all) => all.find((request) => Str.endsWith(suffix)(request.path))))

const spec = { size: "small" as const, idleStop: Duration.minutes(30), labels: { project: "retro" } }

const key = SshPublicKey.make("ssh-ed25519 AAAAC3Nza shane@mac")

const reasonTag = (error: { readonly reason: { readonly _tag: string } }) => error.reason._tag

describe("BoatDevbox", () => {
  it.effect("create sends the size, idle stop, labels and an idempotency key, and waits until the box is ready", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))

      assert.strictEqual(box.status._tag, "Ready")
      assert.deepStrictEqual(box.labels, { project: "retro" })
      assert.strictEqual<string>(box.name, box.id)

      const [created] = yield* requests
      assert.strictEqual(created?.method, "POST")
      assert.deepStrictEqual(created?.body, { type: "small", ttlSeconds: 1800, labels: { project: "retro" } })
      assert.match(created?.headers["idempotency-key"] ?? "", /^[0-9a-f-]{36}$/)
      assert.strictEqual(created?.headers["authorization"], "Bearer sim-key")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("create passes a name when one is given", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create({ ...spec, name: BoxName.make("retro-loop") }))

      assert.strictEqual(box.name, "retro-loop")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("create reports no capacity when boat has no machine", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, startsLeft: 0 }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(settle(devbox.create(spec)))

      assert.strictEqual(reasonTag(error), "NoCapacity")
      assert.include(error.message, "no machine is ready")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("create reports boat's refusal, such as a size the plan does not include", () =>
    Effect.gen(function* () {
      const refusal = {
        code: "machine_class_plan_required",
        message: "xlarge needs the $100/month plan",
        status: 403
      }
      yield* withSim((state) => ({
        ...state,
        rawFailure: Option.some({ status: 403, text: JSON.stringify({ ...refusal, error: refusal }) })
      }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(settle(devbox.create({ ...spec, size: "xlarge" })))

      assert.strictEqual(reasonTag(error), "Rejected")
      assert.include(error.message, "xlarge needs the $100/month plan")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("a box that errors while starting fails with boat's reason", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, startPath: ["provisioning", "error"] }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(settle(devbox.create(spec)))

      assert.strictEqual(reasonTag(error), "BoxFailed")
      assert.include(error.message, "the machine reported an error")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("a cancelled start says no machine was available", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, startPath: ["cancelled"] }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(settle(devbox.create(spec)))

      assert.include(error.message, "no machine was available")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("a box that never becomes ready times out", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, startPath: ["provisioning", "cloning"] }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(settle(devbox.create(spec)))

      assert.strictEqual(reasonTag(error), "TimedOut")
      assert.include(error.message, "did not become ready")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("get reports an unknown box and a box whose data expired as not found", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, expired: ["bx_expired1"] }))
      const devbox = yield* Devbox
      const missing = yield* Effect.flip(devbox.get(BoxId.make("bx_missing1")))
      const expired = yield* Effect.flip(devbox.get(BoxId.make("bx_expired1")))

      assert.strictEqual(reasonTag(missing), "BoxNotFound")
      assert.strictEqual(reasonTag(expired), "BoxNotFound")
      assert.include(expired.message, "bx_expired1")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("list follows every page and filters by label", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      yield* settle(Effect.forEach([1, 2, 3], () => devbox.create(spec)))
      yield* settle(devbox.create({ ...spec, labels: { project: "life" } }))
      yield* withSim((state) => ({ ...state, pageSize: 2 }))

      const retro = yield* devbox.list({ project: "retro" })
      const all = yield* devbox.list({})

      assert.strictEqual(retro.length, 3)
      assert.strictEqual(all.length, 4)
      assert.isTrue((yield* requests).some((request) => Str.includes("label=project%3Dretro")(request.query)))
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("stop waits until the box is archived and resume waits until it is ready again", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))
      const stopped = yield* settle(devbox.stop(box.id))
      const resumed = yield* settle(devbox.resume(box.id))

      assert.strictEqual(stopped.status._tag, "Stopped")
      assert.strictEqual(resumed.status._tag, "Ready")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("fork starts a new ready box with its own labels", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const source = yield* settle(devbox.create(spec))
      const forked = yield* settle(devbox.fork(source.id, { ticket: "t-1" }))

      assert.notStrictEqual(forked.id, source.id)
      assert.deepStrictEqual(forked.labels, { ticket: "t-1" })
      assert.strictEqual(forked.status._tag, "Ready")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("a fork boat is still creating is waited for with the same idempotency key", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const source = yield* settle(devbox.create(spec))
      yield* withSim((state) => ({ ...state, stillCreating: 2 }))
      const forked = yield* settle(devbox.fork(source.id, { ticket: "t-2" }))

      assert.strictEqual(forked.status._tag, "Ready")
      const keys = (yield* requests)
        .filter((request) => Str.endsWith("/fork")(request.path))
        .map((request) => request.headers["idempotency-key"])
      assert.strictEqual(keys.length, 3)
      assert.strictEqual(new Set(keys).size, 1)
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("exec runs the command with its directory and timeout and returns boat's result", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({
        ...state,
        commandResult: { exitCode: 1, stdout: "out", stderr: "err", timedOut: false }
      }))
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))
      const result = yield* devbox.exec(box.id, { command: "bun test", cwd: "repo", timeout: Duration.seconds(90) })

      assert.deepStrictEqual(result, { exitCode: 1, stdout: "out", stderr: "err", timedOut: false })
      const sent = yield* sentTo("/commands")
      assert.deepStrictEqual(sent?.body, { command: "bun test", timeoutSeconds: 90, cwd: "repo" })
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("exec without a directory runs in boat's work directory", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))
      yield* devbox.exec(box.id, { command: "pwd", timeout: Duration.seconds(1.5) })

      const sent = yield* sentTo("/commands")
      assert.deepStrictEqual(sent?.body, { command: "pwd", timeoutSeconds: 2 })
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("exec refuses timeouts boat cannot honour without calling boat", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const id = BoxId.make("bx_anything")
      const tooLong = yield* Effect.flip(devbox.exec(id, { command: "sleep 1", timeout: Duration.minutes(11) }))
      const none = yield* Effect.flip(devbox.exec(id, { command: "sleep 1", timeout: Duration.zero }))

      assert.include(tooLong.message, "at most 600 seconds")
      assert.include(none.message, "at least one second")
      assert.deepStrictEqual(yield* requests, [])
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("authorizeSsh connects to the machine's own address on port 22", () =>
    Effect.gen(function* () {
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))
      const target = yield* devbox.authorizeSsh(box.id, key)

      assert.deepStrictEqual(target, { host: "203.0.113.10", port: 22, user: "user", hostKey: "ssh-ed25519 HOSTKEY" })
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("authorizeSsh uses the forwarded endpoint when the machine has no public address", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, sshKey: { machineIp: null, sshEndpoint: "198.51.100.7:22001" } }))
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))
      const target = yield* devbox.authorizeSsh(box.id, key)

      assert.strictEqual(target.host, "198.51.100.7")
      assert.strictEqual(target.port, 22001)
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("authorizeSsh fails when boat gives no address", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, sshKey: { machineIp: null, sshEndpoint: null } }))
      const devbox = yield* Devbox
      const box = yield* settle(devbox.create(spec))
      const error = yield* Effect.flip(devbox.authorizeSsh(box.id, key))

      assert.strictEqual(reasonTag(error), "BoxFailed")
      assert.include(error.message, "no SSH address")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("an unreachable boat is reported as unreachable", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, reachable: false }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(settle(devbox.list({})))

      assert.strictEqual(reasonTag(error), "Unreachable")
      assert.include(error.message, "cannot reach the provider")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("an error without boat's envelope is reported with its HTTP status", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, rawFailure: Option.some({ status: 418, text: "teapot" }) }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(devbox.get(BoxId.make("bx_anything")))

      assert.strictEqual(reasonTag(error), "Rejected")
      assert.include(error.message, "HTTP 418")
    }).pipe(Effect.provide(TestDevbox))
  )

  it.effect("a success that does not match boat's schema is rejected rather than trusted", () =>
    Effect.gen(function* () {
      yield* withSim((state) => ({ ...state, rawFailure: Option.some({ status: 200, text: '{"sandbox":{}}' }) }))
      const devbox = yield* Devbox
      const error = yield* Effect.flip(devbox.get(BoxId.make("bx_anything")))

      assert.strictEqual(reasonTag(error), "Rejected")
    }).pipe(Effect.provide(TestDevbox))
  )
})

const statusCases: ReadonlyArray<readonly [BoatState, string]> = [
  ["init", "Starting"],
  ["provisioning", "Starting"],
  ["provisioned", "Starting"],
  ["cloning", "Starting"],
  ["ready", "Ready"],
  ["idle", "Ready"],
  ["running", "Ready"],
  ["archiving", "Stopping"],
  ["archived", "Stopped"],
  ["error", "Failed"],
  ["cancelled", "Failed"]
]

describe("boxOf", () => {
  it.each(statusCases)("boat's %s state is a %s box", (state, status) => {
    assert.strictEqual(boxOf({ id: "bx_23456789", state }).status._tag, status)
  })

  it("a failed box keeps boat's own reason", () => {
    const box = boxOf({ id: "bx_23456789", state: "error", error: "disk full" })

    assert.deepStrictEqual(box.status, { _tag: "Failed", reason: "disk full" })
  })

  it("an unnamed box is named by its id", () => {
    assert.strictEqual<string>(boxOf({ id: "bx_23456789", name: "", state: "idle" }).name, "bx_23456789")
  })
})
