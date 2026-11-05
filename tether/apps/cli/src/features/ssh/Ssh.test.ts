import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { BoxId, Host, SshUser } from "@tether/devbox"
import { ConfigProvider, Effect, FileSystem, Layer, Path, PlatformError } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { Ssh } from "./Ssh.ts"

const box = BoxId.make("bx_23456789")

const target = { host: Host.make("203.0.113.10"), port: 22, user: SshUser.make("user"), hostKey: "ssh-ed25519 KEY" }

const sshWith = (env: Record<string, string>, spawner: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>) =>
  Effect.provide(
    Effect.service(Ssh),
    Ssh.layer.pipe(Layer.provide([spawner, ConfigProvider.layer(ConfigProvider.fromEnv({ env }))]))
  )

const spawnsOk = Layer.mock(ChildProcessSpawner.ChildProcessSpawner)({
  exitCode: () => Effect.succeed(ChildProcessSpawner.ExitCode(0))
})

const noSsh = Layer.mock(ChildProcessSpawner.ChildProcessSpawner)({
  exitCode: () => Effect.fail(PlatformError.systemError({ _tag: "NotFound", module: "ChildProcess", method: "spawn" }))
})

describe("Ssh", () => {
  it.effect(
    "keeps pinned host keys under HOME/.local/state when XDG_STATE_HOME is not set, and signs in with HOME's ed25519 key",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path
        const ssh = yield* sshWith({ HOME: "/home/shane" }, spawnsOk)

        assert.strictEqual(
          ssh.knownHostsDirectory,
          path.join("/home/shane", ".local", "state", "tether", "known_hosts")
        )
        assert.strictEqual(ssh.defaultIdentity, path.join("/home/shane", ".ssh", "id_ed25519"))
      }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("reports a state directory it cannot write to", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped()
      const blocked = path.join(dir, "file")
      yield* fs.writeFileString(blocked, "")
      const ssh = yield* sshWith({ XDG_STATE_HOME: blocked, HOME: dir }, spawnsOk)

      const error = yield* Effect.flip(ssh.connect(box, target, "/keys/id"))

      assert.include(error.message, "cannot write the pinned host key")
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("says so when ssh cannot be started", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const dir = yield* fs.makeTempDirectoryScoped()
      const ssh = yield* sshWith({ XDG_STATE_HOME: dir, HOME: dir }, noSsh)

      const error = yield* Effect.flip(ssh.connect(box, target, "/keys/id"))

      assert.include(error.message, "could not start ssh")
    }).pipe(Effect.provide(BunServices.layer))
  )
})
