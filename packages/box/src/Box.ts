import { Sandbox, SandboxError, type SandboxName, Spec } from "@tether/sandbox"
import { type Credential, Policy } from "@tether/ward"
import { Array, Context, Effect, Layer, Option, Pipeable, Record, type Redacted, Schema } from "effect"

export type Limit = { readonly cpus: number; readonly memoryGiB: number }

export const SecretName = Schema.NonEmptyString.pipe(Schema.brand("SecretName"))
export type SecretName = typeof SecretName.Type

export type Grant = { readonly hosts: ReadonlyArray<string>; readonly secret: SecretName }

export type Facet = "credentials" | "limits" | "read-only paths"

export class Credentials extends Context.Service<
  Credentials,
  { resolve(secret: SecretName): Effect.Effect<Redacted.Redacted, SandboxError> }
>()("tether/box/Credentials") {
  static readonly fromRecord = (secrets: Readonly<Record<SecretName, Redacted.Redacted>>) =>
    Layer.succeed(
      Credentials,
      Credentials.of({
        resolve: (secret) =>
          Effect.fromOption(Record.get(secrets, secret)).pipe(
            Effect.mapError(
              () => new SandboxError({ action: `find the secret ${secret}`, detail: "no secret has that name" })
            )
          )
      })
    )
}

export class Limits extends Context.Service<
  Limits,
  { apply(name: SandboxName, limit: Limit): Effect.Effect<void, SandboxError> }
>()("tether/box/Limits") {}

export class ReadOnlyPaths extends Context.Service<
  ReadOnlyPaths,
  { apply(name: SandboxName, paths: ReadonlyArray<string>): Effect.Effect<void, SandboxError> }
>()("tether/box/ReadOnlyPaths") {}

export type Box<R, C> = Pipeable.Pipeable & {
  readonly spec: Spec.Spec
  readonly policy: Policy.Policy<C>
  readonly grants: ReadonlyArray<Grant>
  readonly limit: Option.Option<Limit>
  readonly readOnly: ReadonlyArray<string>
  readonly "~requires"?: (_: never) => R
}

export const image = (spec: Spec.Spec): Box<never, unknown> => ({
  ...Pipeable.Prototype,
  spec,
  policy: Policy.make({}),
  grants: [],
  limit: Option.none(),
  readOnly: []
})

export const spec =
  (change: (spec: Spec.Spec) => Spec.Spec) =>
  <R, C>(box: Box<R, C>): Box<R, C> => ({ ...box, spec: change(box.spec) })

export const install = (...names: ReadonlyArray<string>) => spec(Spec.install(...names))

export const setup = (command: string) => spec(Spec.setup(command))

export const env = (name: string, value: string) => spec(Spec.env(name, value))

export const policy =
  <C>(added: Policy.Policy<C>) =>
  <R, C0>(box: Box<R, C0>): Box<R, C0 & C> => ({ ...box, policy: Policy.combine<C0 & C>(box.policy, added) })

export const allow = <C>(hosts: ReadonlyArray<string>, match: Policy.Match<C>) =>
  policy(Policy.make<C>({ intercept: hosts, rules: [Policy.allow(match)] }))

export const tunnel = (...hosts: ReadonlyArray<string>) => policy(Policy.make<unknown>({ tunnel: hosts }))

export const credential =
  (hosts: ReadonlyArray<string>, secret: SecretName) =>
  <R, C>(box: Box<R, C>): Box<R | Credentials, C> => ({ ...box, grants: [...box.grants, { hosts, secret }] })

export const limits =
  (limit: Limit) =>
  <R, C>(box: Box<R, C>): Box<R | Limits, C> => ({ ...box, limit: Option.some(limit) })

export const readOnly =
  (...paths: ReadonlyArray<string>) =>
  <R, C>(box: Box<R, C>): Box<R | ReadOnlyPaths, C> => ({ ...box, readOnly: Array.dedupe([...box.readOnly, ...paths]) })

const when = (used: boolean, facet: Facet): ReadonlyArray<Facet> => (used ? [facet] : [])

export const facets = <R, C>(box: Box<R, C>): ReadonlyArray<Facet> => [
  ...when(Array.isReadonlyArrayNonEmpty(box.grants), "credentials"),
  ...when(Option.isSome(box.limit), "limits"),
  ...when(Array.isReadonlyArrayNonEmpty(box.readOnly), "read-only paths")
]

const cannot = (name: SandboxName, facet: Facet) =>
  new SandboxError({
    action: `provision ${name}`,
    detail: `this provisioner cannot enforce ${facet}, so it will not start a box that asks for them`
  })

const enforcer = <I, S>(key: Context.Key<I, S>, name: SandboxName, facet: Facet) =>
  Effect.flatMap(
    Effect.serviceOption(key),
    Option.match({ onNone: () => Effect.fail(cannot(name, facet)), onSome: Effect.succeed })
  )

const credentialsFor = Effect.fnUntraced(function* (name: SandboxName, grants: ReadonlyArray<Grant>) {
  if (!Array.isReadonlyArrayNonEmpty(grants)) return []
  const store = yield* enforcer(Credentials, name, "credentials")

  return yield* Effect.forEach(grants, (grant) =>
    Effect.map(store.resolve(grant.secret), (authorization): Credential => ({ hosts: grant.hosts, authorization }))
  )
})

const planLimit = (name: SandboxName, limit: Option.Option<Limit>) =>
  Option.match(limit, {
    onNone: () => Effect.succeed(Effect.void),
    onSome: (found) => Effect.map(enforcer(Limits, name, "limits"), (service) => service.apply(name, found))
  })

const planReadOnly = (name: SandboxName, paths: ReadonlyArray<string>) =>
  Array.isReadonlyArrayNonEmpty(paths)
    ? Effect.map(enforcer(ReadOnlyPaths, name, "read-only paths"), (service) => service.apply(name, paths))
    : Effect.succeed(Effect.void)

export type Provision<C> = {
  readonly name: SandboxName
  readonly context: C
  readonly fresh: boolean
}

const provisioned = Effect.fn("Box.provision")(function* <C>(box: Box<unknown, C>, options: Provision<C>) {
  yield* Effect.annotateCurrentSpan({ "box.name": options.name, "box.facets": facets(box).join(",") })
  const applyLimit = yield* planLimit(options.name, box.limit)
  const applyReadOnly = yield* planReadOnly(options.name, box.readOnly)
  const sandbox = yield* Sandbox.make({
    name: options.name,
    spec: box.spec,
    policy: box.policy,
    context: options.context,
    credentials: yield* credentialsFor(options.name, box.grants),
    fresh: options.fresh
  })
  yield* applyLimit
  yield* applyReadOnly

  return sandbox
})

type Provisioned = ReturnType<typeof provisioned>

export const provision = <R, C>(
  box: Box<R, C>,
  options: Provision<C>
): Effect.Effect<Effect.Success<Provisioned>, Effect.Error<Provisioned>, R | Effect.Services<Provisioned>> =>
  provisioned(box, options)
