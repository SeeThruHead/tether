import { type BoxId, type SshTarget, SshPublicKey } from "@tether/devbox"
import { Config, Context, Effect, FileSystem, Layer, Path, Schema, String as Str } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export const hostKeyAlias = (box: BoxId): string => `tether-${box}`

export const knownHostsLine = (box: BoxId, target: SshTarget): string => `${hostKeyAlias(box)} ${target.hostKey}`

export const sshArgs = (box: BoxId, target: SshTarget, knownHosts: string, identity: string): ReadonlyArray<string> => [
  "-i",
  identity,
  "-p",
  String(target.port),
  "-o",
  `UserKnownHostsFile=${knownHosts}`,
  "-o",
  `HostKeyAlias=${hostKeyAlias(box)}`,
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "IdentitiesOnly=yes",
  `${target.user}@${target.host}`
]

export class SshFailed extends Schema.TaggedError<SshFailed, { readonly brand: unique symbol }>()("SshFailed", {
  detail: Schema.String
}) {
  override get message() {
    return this.detail
  }
}

const stateDirectory = (path: Path.Path) =>
  Config.String("XDG_STATE_HOME").pipe(
    Config.orElse(() => Config.String("HOME").pipe(Config.map((home) => path.join(home, ".local", "state"))))
  )

export class Ssh extends Context.Service<
  Ssh,
  {
    readonly knownHostsDirectory: string
    readonly defaultIdentity: string
    readPublicKey(identity: string): Effect.Effect<SshPublicKey, SshFailed>
    connect(box: BoxId, target: SshTarget, identity: string): Effect.Effect<number, SshFailed>
  }
>()("tether/cli/features/ssh/Ssh") {
  static readonly layer = Layer.effect(
    Ssh,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const state = yield* stateDirectory(path)
      const home = yield* Config.String("HOME")
      const knownHostsDirectory = path.join(state, "tether", "known_hosts")
      const defaultIdentity = path.join(home, ".ssh", "id_ed25519")

      const readPublicKey = Effect.fn("Ssh.readPublicKey")(function* (identity: string) {
        const file = `${identity}.pub`

        const text = yield* fs
          .readFileString(file)
          .pipe(Effect.mapError(() => new SshFailed({ detail: `cannot read the public key ${file}` })))

        return yield* Schema.decodeEffect(SshPublicKey)(Str.trim(text)).pipe(
          Effect.mapError(() => new SshFailed({ detail: `${file} is not an OpenSSH public key` }))
        )
      })

      const connect = Effect.fn("Ssh.connect")(function* (box: BoxId, target: SshTarget, identity: string) {
        yield* Effect.annotateCurrentSpan({ "box.id": box, "ssh.host": target.host, "ssh.port": target.port })
        const knownHosts = path.join(knownHostsDirectory, box)
        yield* fs.makeDirectory(knownHostsDirectory, { recursive: true }).pipe(
          Effect.andThen(fs.writeFileString(knownHosts, `${knownHostsLine(box, target)}\n`)),
          Effect.mapError(() => new SshFailed({ detail: `cannot write the pinned host key to ${knownHosts}` }))
        )

        return yield* spawner
          .exitCode(
            ChildProcess.make("ssh", sshArgs(box, target, knownHosts, identity), {
              stdin: "inherit",
              stdout: "inherit",
              stderr: "inherit"
            })
          )
          .pipe(Effect.mapError(() => new SshFailed({ detail: "could not start ssh; is OpenSSH installed?" })))
      })

      return Ssh.of({ knownHostsDirectory, defaultIdentity, readPublicKey, connect })
    })
  )
}
