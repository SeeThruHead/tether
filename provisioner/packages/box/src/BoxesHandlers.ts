import { Limits, ReadOnlyPaths, SecretFiles } from "./Needs.ts"
import { Boxes, type BoxName, type ClaimRequest, type Proxy, ProvisionerError } from "@tether/provisioner-client"
import { quote, Runtime, SandboxName, Spec, warded } from "@tether/sandbox"
import { Token } from "@tether/ward"
import { Array, Effect, FileSystem, Option, Predicate, Schema, String } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { Base64 } from "effect/encoding"

export const proxyUrl = (token: string, proxy: Proxy): string => `http://${token}:ward@${proxy.host}:${proxy.port}`

const refused = (error: { readonly action: string; readonly detail: string }) =>
  new ProvisionerError({ action: error.action, detail: error.detail })

const cannot = (name: BoxName, need: string) =>
  new ProvisionerError({
    action: `claim ${name}`,
    detail: `this provisioner cannot provide ${need}, so it will not start a box that needs them`
  })

const nameOf = (name: BoxName) => SandboxName.make(name)

const notFound = /No such file or directory/

export const readOut = (path: string): string => `base64 -w0 ${quote(path)}`

export const readIn = (
  path: string,
  result: { readonly exitCode: number; readonly stdout: string; readonly stderr: string }
): Effect.Effect<Uint8Array | null, ProvisionerError> => {
  const action = `read ${path} out of the box`

  if (result.exitCode !== 0 && notFound.test(result.stderr)) return Effect.succeed(null)

  if (result.exitCode !== 0) return Effect.fail(refused({ action, detail: String.trim(result.stderr) }))

  return Effect.mapError(Effect.fromResult(Base64.decode(String.trim(result.stdout))), (error) =>
    refused({ action, detail: error.message })
  )
}

export const BoxesHandlers = Boxes.toLayer(
  Effect.gen(function* () {
    const runtime = yield* Runtime
    const limits = yield* Limits
    const secretFiles = yield* SecretFiles
    const readOnly = yield* Effect.serviceOption(ReadOnlyPaths)
    const random = yield* SecureRandom.SecureRandom
    const digest = yield* Digest.Digest
    const fs = yield* FileSystem.FileSystem

    const newToken = Effect.orDie(Effect.flatMap(random.uuidV4(), Schema.decodeEffect(Token)))

    const imageOf = (spec: Spec.Spec) =>
      Effect.map(
        Effect.orDie(Effect.provideService(Spec.hash(spec), Digest.Digest, digest)),
        (hash) => `tether-box:${hash}`
      )

    const lockDown = (name: BoxName, paths: ReadonlyArray<string>) => {
      if (!Array.isReadonlyArrayNonEmpty(paths)) return Effect.void

      return Option.match(readOnly, {
        onNone: () => Effect.fail(cannot(name, "read-only paths")),
        onSome: (enforcer) => Effect.mapError(enforcer.apply(nameOf(name), paths), refused)
      })
    }

    const claim = Effect.fn("BoxesHandlers.claim")(function* (input: ClaimRequest) {
      const name = nameOf(input.name)

      if (input.fresh) yield* runtime.remove(name)
      const spec = warded(input.spec, input.proxy.authority)
      const image = yield* imageOf(spec)
      const { built } = yield* runtime.image(spec, image)
      const existing = yield* runtime.find(name)
      const found = Option.filter(existing, (box) => box.image === image)
      const token = yield* Option.match(found, { onNone: () => newToken, onSome: (box) => Effect.succeed(box.token) })
      yield* Option.match(found, {
        onNone: () => runtime.start({ name, image, token, proxy: proxyUrl(token, input.proxy) }),
        onSome: (box) => (box.running ? Effect.void : runtime.resume(name))
      })

      if (input.size !== null) yield* limits.apply(name, input.size)
      yield* lockDown(input.name, input.readOnly)

      if (Array.isReadonlyArrayNonEmpty(input.secrets)) yield* secretFiles.deliver(name, input.secrets)

      return { name: input.name, image, token, reused: { image: !built, box: Option.isSome(found) } }
    }, Effect.mapError(refused))

    const find = Effect.fn("BoxesHandlers.find")(function* (input: { readonly name: BoxName }) {
      const found = yield* runtime.find(nameOf(input.name))

      return Option.getOrNull(Option.map(found, (box) => ({ name: input.name, ...box })))
    }, Effect.mapError(refused))

    const upload = Effect.fn("BoxesHandlers.upload")(
      function* (input: {
        readonly name: BoxName
        readonly path: string
        readonly content: Uint8Array
        readonly executable: boolean
      }) {
        const local = yield* fs.makeTempFileScoped()
        yield* fs.writeFile(local, input.content)
        yield* fs.chmod(local, input.executable ? 0o755 : 0o644)
        yield* runtime.upload(nameOf(input.name), local, input.path)
      },
      Effect.scoped,
      Effect.mapError((error) =>
        Predicate.isTagged(error, "SandboxError")
          ? refused(error)
          : refused({ action: "stage the upload", detail: error.message })
      )
    )

    const download = Effect.fn("BoxesHandlers.download")(function* (input: {
      readonly name: BoxName
      readonly path: string
    }) {
      const result = yield* Effect.mapError(runtime.exec(nameOf(input.name), readOut(input.path)), refused)

      return yield* readIn(input.path, result)
    })

    return {
      claim,
      find,
      upload,
      download,
      exec: (input) => Effect.mapError(runtime.exec(nameOf(input.name), input.command), refused),
      resume: (input) => Effect.mapError(runtime.resume(nameOf(input.name)), refused),
      seal: (input) => Effect.mapError(runtime.seal(nameOf(input.name)), refused),
      unseal: (input) => Effect.mapError(runtime.unseal(nameOf(input.name)), refused),
      rename: (input) => Effect.mapError(runtime.rename(nameOf(input.from), nameOf(input.to)), refused),
      release: (input) => Effect.mapError(runtime.remove(nameOf(input.name)), refused),
      attach: (input) => Effect.mapError(runtime.attach(nameOf(input.name), input.command), refused)
    }
  })
)
