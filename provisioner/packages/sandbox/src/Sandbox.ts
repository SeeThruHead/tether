import { type Credential, type Policy, Token } from "@tether/ward"
import { Context, Effect, Layer, Option, Schema, pipe } from "effect"
import { SecureRandom } from "effect/crypto"
import { boxUser } from "./docker/DockerRuntime.ts"
import { EgressProxy } from "./EgressProxy.ts"
import { type ExecResult, Runtime, type SandboxError, type SandboxName } from "./Runtime.ts"
import * as Spec from "./Spec.ts"

export const warded = (spec: Spec.Spec, authority: string): Spec.Spec =>
  pipe(
    spec,
    Spec.install("ca-certificates"),
    Spec.file("/usr/local/share/ca-certificates/tether-ward.crt", authority),
    Spec.setup("update-ca-certificates"),
    Spec.env("NODE_EXTRA_CA_CERTS", "/etc/ssl/certs/ca-certificates.crt"),
    Spec.env("TETHER_BOX_UID", `${boxUser}`)
  )

export class Sandbox extends Context.Service<
  Sandbox,
  {
    readonly name: SandboxName
    readonly image: string
    readonly reused: { readonly image: boolean; readonly box: boolean }
    exec(command: string): Effect.Effect<ExecResult, SandboxError>
    upload(from: string, to: string): Effect.Effect<void, SandboxError>
    attach(command: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, SandboxError>
    remove: Effect.Effect<void, SandboxError>
    seal: Effect.Effect<void, SandboxError>
    unseal: Effect.Effect<void, SandboxError>
  }
>()("tether/sandbox/Sandbox") {
  static readonly make = Effect.fn("Sandbox.make")(function* <C>(options: {
    readonly name: SandboxName
    readonly spec: Spec.Spec
    readonly policy: Policy.Policy<C>
    readonly context: C
    readonly credentials: ReadonlyArray<Credential>
    readonly fresh: boolean
  }) {
    const runtime = yield* Runtime
    const egress = yield* EgressProxy
    const random = yield* SecureRandom.SecureRandom

    yield* options.fresh ? runtime.remove(options.name) : Effect.void
    const spec = warded(options.spec, egress.authority)
    const image = `tether-box:${yield* Effect.orDie(Spec.hash(spec))}`
    const { built } = yield* runtime.image(spec, image)
    const existing = yield* runtime.find(options.name)
    const found = Option.filter(existing, (box) => box.image === image)

    const token = yield* Option.match(found, {
      onNone: () => Effect.orDie(Effect.flatMap(random.uuidV4(), Schema.decodeEffect(Token))),
      onSome: (box) => Effect.succeed(box.token)
    })

    const proxy = yield* egress.admit({
      box: options.name,
      token,
      policy: options.policy,
      context: options.context,
      credentials: options.credentials
    })

    yield* Option.match(found, {
      onNone: () => runtime.start({ name: options.name, image, token, proxy }),
      onSome: (box) => (box.running ? Effect.void : runtime.resume(options.name))
    })

    return Sandbox.of({
      name: options.name,
      image,
      reused: { image: !built, box: Option.isSome(found) },
      exec: (command) => runtime.exec(options.name, command),
      upload: (from, to) => runtime.upload(options.name, from, to),
      attach: (command) => runtime.attach(options.name, command),
      remove: runtime.remove(options.name),
      seal: runtime.seal(options.name),
      unseal: runtime.unseal(options.name)
    })
  })

  static readonly layer = <C>(options: {
    readonly name: SandboxName
    readonly spec: Spec.Spec
    readonly policy: Policy.Policy<C>
    readonly context: C
    readonly credentials: ReadonlyArray<Credential>
    readonly fresh: boolean
  }) => Layer.effect(Sandbox, Sandbox.make(options))
}
