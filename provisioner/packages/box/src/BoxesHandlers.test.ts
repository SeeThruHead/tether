import { BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { BoxName, Boxes, type ClaimRequest } from "@tether/provisioner-client"
import { PveRuntime, Spec } from "@tether/sandbox"
import { fakePve } from "@tether/sandbox/testing"
import { Array, Effect, FileSystem, Layer, Option, PlatformError, Redacted, Ref, Stream, String, pipe } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { type RpcClient, RpcTest } from "effect/rpc"
import { BoxesHandlers, proxyUrl, readIn, readOut } from "./BoxesHandlers.ts"
import { ReadOnlyPaths } from "./Needs.ts"
import { PveLimits, PveSecretFiles } from "./pve/PveProvisioner.ts"

type Fake = Effect.Success<typeof fakePve>

type Client = RpcClient.FromGroup<typeof Boxes>

const box = BoxName.make("tether-run")

const proxy = { host: "tether-gate", port: 7701, authority: "-----BEGIN CERTIFICATE-----" }

const request: ClaimRequest = {
  name: box,
  spec: pipe(Spec.from("debian:13-slim"), Spec.install("git")),
  proxy,
  size: { cpus: 1, memoryGiB: 1 },
  secrets: [{ path: "/run/secrets/db", value: Redacted.make("s3cret") }],
  readOnly: [],
  fresh: false
}

const withClient = Effect.fnUntraced(function* <A, E>(
  body: (client: Client, fake: Fake) => Effect.Effect<A, E>,
  files: Layer.Layer<FileSystem.FileSystem | ReadOnlyPaths> | Layer.Layer<FileSystem.FileSystem> = BunServices.layer
) {
  const fake = yield* fakePve
  const services = Layer.mergeAll(PveRuntime, PveLimits, PveSecretFiles).pipe(Layer.provideMerge(fake.layer))
  const handlers = BoxesHandlers.pipe(Layer.provide(Layer.mergeAll(services, files, BunCrypto.layer)))

  return yield* Effect.flatMap(RpcTest.makeClient(Boxes), (client) => body(client, fake)).pipe(
    Effect.provide(handlers),
    Effect.scoped
  )
})

const named = (fake: Fake, name: string) =>
  Effect.map(Ref.get(fake.vms), (all) => Array.findFirst(all, (vm) => vm.name === name))

describe("the provisioner's Boxes calls", () => {
  it.effect(
    "claims a box: bakes its image, starts it behind the proxy with a fresh token, sizes it and gives it its secrets",
    () =>
      withClient(
        Effect.fnUntraced(function* (client: Client, fake: Fake) {
          const claimed = yield* client.claim(request)
          const shells = yield* Ref.get(fake.shells)
          const environment = Array.findFirst(shells, (shell) => shell.remote === "cat >> /etc/environment")
          const secret = Array.findFirst(shells, (shell) => String.includes("/run/secrets/db")(shell.remote))
          const vm = yield* named(fake, box)

          expect(claimed.reused).toEqual({ image: false, box: false })
          expect(claimed.image).toMatch(/^tether-box:[0-9a-f]{16}$/)
          expect(Option.map(environment, (shell) => shell.stdin)).toEqual(
            Option.some(expect.stringContaining(`${claimed.token}:ward@192.168.0.29:7701`))
          )
          expect(Option.map(secret, (shell) => shell.stdin)).toEqual(Option.some("s3cret"))
          expect(Option.map(vm, (one) => [one.cores, one.memory])).toEqual(Option.some([1, 1024]))
          expect(proxyUrl("t", proxy)).toBe("http://t:ward@tether-gate:7701")
        })
      )
  )

  it.effect(
    "reattaches the same box with its token, resumes a stopped one, and starts again when asked for a fresh one",
    () =>
      withClient(
        Effect.fnUntraced(function* (client: Client, fake: Fake) {
          const first = yield* client.claim(request)
          const again = yield* client.claim({ ...request, size: null, secrets: [] })
          yield* Ref.update(
            fake.vms,
            Array.map((vm) => (vm.name === box ? { ...vm, status: "stopped" } : vm))
          )
          const resumed = yield* client.claim({ ...request, size: null, secrets: [] })
          const fresh = yield* client.claim({ ...request, fresh: true })
          const vm = yield* named(fake, box)

          expect(again).toEqual({ ...first, reused: { image: true, box: true } })
          expect(resumed.token).toBe(first.token)
          expect(Option.map(vm, (one) => one.status)).toEqual(Option.some("running"))
          expect(fresh.reused.box).toBe(false)
          expect(fresh.token).not.toBe(first.token)
        })
      )
  )

  it.effect("refuses read-only paths it cannot enforce, and says what went wrong in the runtime", () =>
    withClient(
      Effect.fnUntraced(function* (client: Client) {
        const readOnly = yield* Effect.flip(client.claim({ ...request, readOnly: ["/etc"] }))
        const missing = yield* Effect.flip(client.exec({ name: BoxName.make("nobody"), command: "true" }))

        expect(readOnly.message).toBe(
          "could not claim tether-run: this provisioner cannot provide read-only paths, so it will not start a box that needs them"
        )
        expect(missing.message).toBe("could not find nobody: no such box on Proxmox")
      })
    )
  )

  it.effect("finds, runs in, uploads to, seals, unseals, renames, attaches to and releases a box", () =>
    withClient(
      Effect.fnUntraced(function* (client: Client, fake: Fake) {
        const none = yield* client.find({ name: box })
        const claimed = yield* client.claim(request)
        const found = yield* client.find({ name: box })
        const ran = yield* client.exec({ name: box, command: "bun test" })
        yield* client.upload({
          name: box,
          path: "/home/box/pi-env",
          content: new TextEncoder().encode("daemon"),
          executable: true
        })
        yield* client.seal({ name: box })
        yield* client.unseal({ name: box })
        yield* client.resume({ name: box })
        const renamed = BoxName.make("tether-renamed")
        yield* client.rename({ from: box, to: renamed })
        const argv = yield* client.attach({ name: renamed, command: ["/home/box/pi-env"] })
        yield* client.release({ name: renamed })
        const gone = yield* named(fake, renamed)
        const copies = yield* Ref.get(fake.copies)

        expect(none).toBeNull()
        expect(found).toEqual({ name: box, image: claimed.image, token: claimed.token, running: true })
        expect(ran.stdout).toBe("ran bash -s")
        expect(copies).toEqual([expect.stringMatching(/ 10\.0\.0\.\d+:\/home\/box\/pi-env$/)])
        expect(argv).toEqual(["ssh", expect.stringMatching(/^root@/), "/home/box/pi-env"])
        expect(gone).toEqual(Option.none())
      })
    )
  )

  it.effect("says when it could not stage an upload", () =>
    withClient(
      Effect.fnUntraced(function* (client: Client) {
        yield* client.claim(request)

        const failed = yield* Effect.flip(
          client.upload({ name: box, path: "/x", content: new TextEncoder().encode("x"), executable: false })
        )

        expect(failed.message).toContain("could not stage the upload")
      }),
      Layer.mergeAll(
        BunServices.layer,
        FileSystem.layerNoop({
          makeTempFileScoped: () =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "makeTempFileScoped"
              })
            )
        })
      )
    )
  )

  it.effect(
    "stages an upload with mode 755 when asked to be executable and 644 otherwise, so the box user can use it",
    () =>
      Effect.gen(function* () {
        const modes = yield* Ref.make<ReadonlyArray<string>>([])

        const staging = FileSystem.layerNoop({
          makeTempFileScoped: () => Effect.succeed("/staged"),
          writeFile: () => Effect.void,
          chmod: (path, mode) => Ref.update(modes, (all) => [...all, `${path} ${mode.toString(8)}`])
        })

        yield* withClient(
          Effect.fnUntraced(function* (client: Client) {
            yield* client.claim(request)
            const content = new TextEncoder().encode("x")
            yield* client.upload({ name: box, path: "/home/box/pi-env", content, executable: true })
            yield* client.upload({ name: box, path: "/home/box/notes", content, executable: false })
          }),
          Layer.mergeAll(BunServices.layer, staging)
        )
        const changed = yield* Ref.get(modes)

        expect(changed).toEqual(["/staged 755", "/staged 644"])
      })
  )

  it.effect("locks paths read-only where the provisioner can", () =>
    Effect.gen(function* () {
      const locked = yield* Ref.make<ReadonlyArray<string>>([])

      const enforcer = Layer.succeed(
        ReadOnlyPaths,
        ReadOnlyPaths.of({
          apply: (name, paths) => Ref.update(locked, (all) => [...all, `${name} ${paths.join(",")}`])
        })
      )

      yield* withClient(
        (client: Client) => client.claim({ ...request, readOnly: ["/etc", "/usr"] }),
        Layer.mergeAll(BunServices.layer, enforcer)
      )
      const seen = yield* Ref.get(locked)

      expect(seen).toEqual(["tether-run /etc,/usr"])
    })
  )

  it.effect("says when the runtime could not copy an upload into the box", () =>
    withClient(
      Effect.fnUntraced(function* (client: Client, fake: Fake) {
        yield* client.claim(request)
        yield* Ref.set(fake.failures, ["copy"])

        const failed = yield* Effect.flip(
          client.upload({ name: box, path: "/x", content: new TextEncoder().encode("x"), executable: false })
        )

        expect(failed.message).toMatch(/^could not copy .* into tether-run: scp failed$/)
      })
    )
  )

  it.effect(
    "reads a file out of a box with an awkward name, null when there is none, and says why when it cannot",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const directory = yield* fs.makeTempDirectoryScoped()

        const bash = (path: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(ChildProcess.make("bash", ["-c", readOut(path)]))

              const [stdout, stderr] = yield* Effect.all(
                [Stream.mkString(Stream.decodeText(handle.stdout)), Stream.mkString(Stream.decodeText(handle.stderr))],
                { concurrency: 2 }
              )

              const exitCode = yield* handle.exitCode

              return yield* readIn(path, { exitCode, stdout, stderr })
            })
          )

        yield* fs.writeFileString(`${directory}/it's here.jsonl`, "hi\n")
        yield* fs.makeDirectory(`${directory}/locked`)
        yield* fs.writeFileString(`${directory}/locked/s.jsonl`, "hidden")
        yield* fs.chmod(`${directory}/locked`, 0o000)

        const read = yield* bash(`${directory}/it's here.jsonl`)
        const none = yield* bash(`${directory}/absent.jsonl`)
        const denied = yield* Effect.flip(bash(`${directory}/locked/s.jsonl`))
        yield* fs.chmod(`${directory}/locked`, 0o755)

        expect(new TextDecoder().decode(read ?? new Uint8Array())).toBe("hi\n")
        expect(none).toBeNull()
        expect(denied.message).toMatch(/^could not read .*\/locked\/s.jsonl out of the box: .*Permission denied$/)
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

  it.effect("says when what came out of the box is not a file's contents", () =>
    withClient(
      Effect.fnUntraced(function* (client: Client) {
        yield* client.claim(request)
        const failed = yield* Effect.flip(client.download({ name: box, path: "/home/box/claude/s.jsonl" }))

        expect(failed.message).toMatch(/^could not read \/home\/box\/claude\/s.jsonl out of the box: /)
      })
    )
  )
})
