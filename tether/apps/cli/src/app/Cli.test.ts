import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { BoatApi, type Box, BoxId, BoxName, type Devbox, makeBoatDevbox } from "@tether/devbox"
import { BoatSim, type SimState, simulatedBoat } from "@tether/devbox/testing"
import {
  Cause,
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Ref,
  String as Str
} from "effect"
import { Command } from "effect/cli"
import { SecureRandom } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner, type CommandLine } from "effect/process"
import { TestClock, TestConsole } from "effect/testing"
import { Ssh } from "../features/ssh/Ssh.ts"
import { causeMessage, describeBox, Failed, makeTether, version } from "./Cli.ts"

const timings = { pollEvery: Duration.seconds(1), startWithin: Duration.seconds(30), stopWithin: Duration.seconds(30) }

type Spawned = { readonly command: string; readonly args: ReadonlyArray<CommandLine.Word> }

const run = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  options: { readonly sshExit?: number; readonly env?: Record<string, string> } = {}
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const state = yield* fs.makeTempDirectoryScoped()
  const spawned = yield* Ref.make<ReadonlyArray<Spawned>>([])

  const spawner = Layer.mock(ChildProcessSpawner.ChildProcessSpawner)({
    exitCode: (command) =>
      Ref.update(spawned, (all) =>
        ChildProcess.isStandardCommand(command) ? [...all, { command: command.command, args: command.args }] : all
      ).pipe(Effect.as(ChildProcessSpawner.ExitCode(options.sshExit ?? 0)))
  })

  const env = { XDG_STATE_HOME: state, HOME: path.join(state, "home"), ...options.env }

  const services = Layer.mergeAll(
    makeBoatDevbox(timings).pipe(Layer.provide(BoatApi.layerNoDeps), Layer.provide(SecureRandom.layerWebCrypto)),
    Ssh.layer.pipe(Layer.provide(spawner))
  ).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))))

  const fiber = yield* Effect.forkChild(
    Command.runWith(makeTether(services), { version })(args).pipe(Effect.provide(TestConsole.layer), Effect.exit)
  )

  yield* TestClock.adjust("2 minutes")
  const exit = yield* Fiber.join(fiber)

  return { exit, spawned: yield* Ref.get(spawned), state }
})

const logged = Effect.gen(function* () {
  return (yield* TestConsole.logLines).map(String)
})

const withSim = (change: (state: SimState) => SimState) =>
  Effect.flatMap(Effect.service(BoatSim), (sim) => Ref.update(sim, change))

const simState = Effect.flatMap(Effect.service(BoatSim), Ref.get)

const sandboxIds = Effect.map(simState, (state) => state.sandboxes.map((sandbox) => sandbox.id))

const failureOf = (exit: Exit.Exit<void, unknown>): string => (Exit.isFailure(exit) ? causeMessage(exit.cause) : "")

const TestEnv = Layer.mergeAll(BunServices.layer, simulatedBoat)

const createBox = Effect.gen(function* () {
  yield* run(["box", "create", "--size", "small"])
  const [id] = yield* sandboxIds

  return id ?? ""
})

describe("tether box", () => {
  it.effect("create starts a box tagged as tether's and prints it once it is ready", () =>
    Effect.gen(function* () {
      const { exit } = yield* run(["box", "create", "--size", "small", "--name", "loop", "--label", "project=retro"])

      assert.strictEqual(exit._tag, "Success")
      const [line] = yield* logged
      assert.match(line ?? "", /^bx_\w{8} {2}loop {2}ready {2}project=retro,owner=tether$/)
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("ls shows tether's boxes unless --all is given", () =>
    Effect.gen(function* () {
      yield* createBox
      yield* withSim((state) => ({
        ...state,
        sandboxes: [...state.sandboxes, { id: "bx_foreign1", state: "idle", labels: {}, upcoming: [] }]
      }))

      yield* run(["box", "ls"])
      yield* run(["box", "ls", "--all"])
      const lines = yield* logged

      assert.strictEqual(lines.filter((line) => Str.includes("owner=tether")(line)).length, 3)
      assert.strictEqual(lines.filter((line) => Str.startsWith("bx_foreign1")(line)).length, 1)
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("ls says so when there are no boxes", () =>
    Effect.gen(function* () {
      yield* run(["box", "ls"])

      const lines = yield* logged
      assert.deepStrictEqual(lines, ["no boxes"])
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("stop, resume and fork print the box they leave behind", () =>
    Effect.gen(function* () {
      const id = yield* createBox
      yield* run(["box", "stop", id])
      yield* run(["box", "resume", id])
      yield* run(["box", "fork", id, "--label", "ticket=t-1"])
      const lines = yield* logged

      assert.match(lines[1] ?? "", /stopped/)
      assert.match(lines[2] ?? "", /ready/)
      assert.match(lines[3] ?? "", /ticket=t-1,owner=tether$/)
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("exec prints the command's output and runs it in the given directory", () =>
    Effect.gen(function* () {
      const id = yield* createBox
      yield* withSim((state) => ({
        ...state,
        commandResult: { exitCode: 0, stdout: "hi", stderr: "warn", timedOut: false }
      }))
      const { exit } = yield* run(["box", "exec", id, "--cwd", "repo", "--timeout", "30", "echo", "hi"])

      assert.strictEqual(exit._tag, "Success")
      const lines = yield* logged
      assert.include(lines, "hi")
      assert.include((yield* TestConsole.errorLines).map(String), "warn")
      const sent = (yield* simState).requests.find((request) => Str.endsWith("/commands")(request.path))
      assert.deepStrictEqual(sent?.body, { command: "echo hi", timeoutSeconds: 30, cwd: "repo" })
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("exec fails when the command fails, is killed or runs out of time", () =>
    Effect.gen(function* () {
      const id = yield* createBox
      yield* withSim((state) => ({ ...state, commandResult: { exitCode: 2, stdout: "", stderr: "", timedOut: false } }))
      const failed = yield* run(["box", "exec", id, "false"])
      yield* withSim((state) => ({
        ...state,
        commandResult: { exitCode: null, stdout: "", stderr: "", timedOut: false }
      }))
      const killed = yield* run(["box", "exec", id, "sleep", "9"])
      yield* withSim((state) => ({
        ...state,
        commandResult: { exitCode: null, stdout: "", stderr: "", timedOut: true }
      }))
      const slow = yield* run(["box", "exec", id, "--timeout", "5", "sleep", "9"])

      assert.strictEqual(failureOf(failed.exit), "the command exited with 2")
      assert.strictEqual(failureOf(killed.exit), "the command exited with a signal")
      assert.strictEqual(failureOf(slow.exit), "the command ran past 5 seconds")
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("ssh sends the public key, pins boat's host key and hands the terminal to ssh", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const id = yield* createBox
      const keys = yield* fs.makeTempDirectoryScoped()
      const identity = path.join(keys, "id_ed25519")
      yield* fs.writeFileString(`${identity}.pub`, "ssh-ed25519 AAAAC3Nza shane@mac\n")

      const { exit, spawned, state } = yield* run(["box", "ssh", id, "-i", identity])

      assert.strictEqual(exit._tag, "Success")
      const knownHosts = path.join(state, "tether", "known_hosts", id)
      const pinned = yield* fs.readFileString(knownHosts)
      assert.strictEqual(pinned, `tether-${id} ssh-ed25519 HOSTKEY\n`)
      assert.deepStrictEqual(spawned, [
        {
          command: "ssh",
          args: [
            "-i",
            identity,
            "-p",
            "22",
            "-o",
            `UserKnownHostsFile=${knownHosts}`,
            "-o",
            `HostKeyAlias=tether-${id}`,
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "IdentitiesOnly=yes",
            "user@203.0.113.10"
          ]
        }
      ])
      const sent = (yield* simState).requests.find((request) => Str.endsWith("/sshkey")(request.path))
      assert.deepStrictEqual(sent?.body, { key: "ssh-ed25519 AAAAC3Nza shane@mac" })
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("ssh keeps the pin under the box's alias when boat forwards a port, and reports a failed session", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const id = yield* createBox
      yield* withSim((state) => ({ ...state, sshKey: { machineIp: null, sshEndpoint: "198.51.100.7:22001" } }))
      const home = yield* fs.makeTempDirectoryScoped()
      yield* fs.makeDirectory(path.join(home, ".ssh"))
      yield* fs.writeFileString(path.join(home, ".ssh", "id_ed25519.pub"), "ssh-ed25519 AAAAC3Nza shane@mac")

      const { exit, spawned, state } = yield* run(["box", "ssh", id], { sshExit: 255, env: { HOME: home } })

      assert.strictEqual(failureOf(exit), "ssh exited with 255")
      const pinned = yield* fs.readFileString(path.join(state, "tether", "known_hosts", id))
      assert.strictEqual(pinned, `tether-${id} ssh-ed25519 HOSTKEY\n`)
      assert.deepStrictEqual(spawned[0]?.args.slice(0, 4), ["-i", path.join(home, ".ssh", "id_ed25519"), "-p", "22001"])
      assert.strictEqual(spawned[0]?.args.at(-1), "user@198.51.100.7")
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("ssh explains a missing or malformed public key before asking boat for anything", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const keys = yield* fs.makeTempDirectoryScoped()
      const bad = path.join(keys, "bad")
      yield* fs.writeFileString(`${bad}.pub`, "not a key")

      const missing = yield* run(["box", "ssh", "bx_23456789", "-i", path.join(keys, "nope")])
      const malformed = yield* run(["box", "ssh", "bx_23456789", "-i", bad])

      assert.strictEqual(failureOf(missing.exit), `cannot read the public key ${path.join(keys, "nope")}.pub`)
      assert.strictEqual(failureOf(malformed.exit), `${bad}.pub is not an OpenSSH public key`)
      const { requests } = yield* simState
      assert.deepStrictEqual(requests, [])
    }).pipe(Effect.provide(TestEnv))
  )

  it.effect("a provider error reaches the user as its message", () =>
    Effect.gen(function* () {
      const { exit } = yield* run(["box", "stop", "bx_missing1"])

      assert.strictEqual(failureOf(exit), "no box bx_missing1; it was deleted or its data expired")
    }).pipe(Effect.provide(TestEnv))
  )
})

describe("startup failures", () => {
  it.effect("a service that cannot start is reported by its message, or in full when it has none", () =>
    Effect.gen(function* () {
      const withMessage = Layer.effectContext<Devbox | Ssh, Failed, never>(
        Effect.fail(new Failed({ detail: "set BOAT_API_KEY" }))
      )

      const without = Layer.effectContext<Devbox | Ssh, number, never>(Effect.fail(42))

      const first = yield* Effect.exit(Command.runWith(makeTether(withMessage), { version })(["box", "ls"]))
      const second = yield* Effect.exit(Command.runWith(makeTether(without), { version })(["box", "ls"]))

      assert.strictEqual(failureOf(first), "set BOAT_API_KEY")
      assert.include(failureOf(second), "42")
    }).pipe(Effect.provide([BunServices.layer, TestConsole.layer]))
  )
})

describe("describeBox", () => {
  it("shows a failed box's reason", () => {
    const box: Box = {
      id: BoxId.make("bx_23456789"),
      name: BoxName.make("loop"),
      status: { _tag: "Failed", reason: "disk full" },
      labels: {}
    }

    assert.strictEqual(describeBox(box), "bx_23456789  loop  failed: disk full  ")
  })
})

const pretty = (error: unknown) => causeMessage(Cause.fail(error))

describe("causeMessage", () => {
  it("falls back to the full cause when the error's message is missing, not text, or empty", () => {
    assert.include(pretty({ message: 7 }), "7")
    assert.include(pretty(new Error("")), "Error")
    assert.strictEqual(pretty(new Error("boom")), "boom")
  })
})
