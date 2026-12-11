import { Sandbox, SandboxError, type SandboxName } from "@tether/sandbox"
import type { Credential, Policy } from "@tether/ward"
import { Array, type Context, Effect, Option, Pipeable } from "effect"
import type { AnyBox, Box, Held } from "./Box.ts"
import * as Egress from "./Egress.ts"
import {
  Credentials,
  type EgressProxy,
  type Limit,
  Limits,
  type Need,
  ReadOnlyPaths,
  type SecretFile,
  SecretFiles
} from "./Needs.ts"

export type Environment<R, C> = Pipeable.Pipeable & {
  readonly egress: Egress.AnyEgress<C>
  readonly limit: Option.Option<Limit>
  readonly "~requires"?: (_: never) => R
}

export type AnyEnvironment<C> = Omit<Environment<never, C>, "~requires">

export type Placed<R, C> = Pipeable.Pipeable & {
  readonly box: AnyBox
  readonly environment: AnyEnvironment<C>
  readonly "~requires"?: (_: never) => R
}

type AnyPlaced<C> = Omit<Placed<never, C>, "~requires">

export const make: Environment<EgressProxy, Policy.NoContext> = {
  ...Pipeable.Prototype,
  egress: Egress.proxy,
  limit: Option.none()
}

export const egress =
  <RE, C>(chosen: Egress.Egress<RE, C>) =>
  <R, C0>(environment: Environment<R, C0>): Environment<R | RE, C> => ({ ...environment, egress: chosen })

export const limits =
  (limit: Limit) =>
  <R, C>(environment: Environment<R, C>): Environment<R | Limits, C> => ({ ...environment, limit: Option.some(limit) })

export const into =
  <RE, C>(environment: Environment<RE, C>) =>
  <RB>(box: Box<RB>): Placed<RB | RE, C> => ({ ...Pipeable.Prototype, box, environment })

const when = (used: boolean, need: Need): ReadonlyArray<Need> => (used ? [need] : [])

const usesSecrets = <R, C>(placed: Placed<R, C>): boolean => {
  if (Array.isReadonlyArrayNonEmpty(placed.box.held)) return true

  return Array.isReadonlyArrayNonEmpty(placed.environment.egress.injections)
}

export const needs = <R, C>(placed: Placed<R, C>): ReadonlyArray<Need> => [
  "the egress proxy",
  ...when(usesSecrets(placed), "credentials"),
  ...when(Option.isSome(placed.environment.limit), "limits"),
  ...when(Array.isReadonlyArrayNonEmpty(placed.box.readOnly), "read-only paths"),
  ...when(Array.isReadonlyArrayNonEmpty(placed.box.held), "secret files")
]

const cannot = (name: SandboxName, need: Need) =>
  new SandboxError({
    action: `provision ${name}`,
    detail: `this provisioner cannot provide ${need}, so it will not start a box that needs them`
  })

const service = <I, S>(key: Context.Key<I, S>, name: SandboxName, need: Need) =>
  Effect.flatMap(
    Effect.serviceOption(key),
    Option.match({ onNone: () => Effect.fail(cannot(name, need)), onSome: Effect.succeed })
  )

const noStep = Effect.succeed(Effect.void)

const planInjections = Effect.fnUntraced(function* (name: SandboxName, injections: ReadonlyArray<Egress.Injection>) {
  if (!Array.isReadonlyArrayNonEmpty(injections)) return []
  const store = yield* service(Credentials, name, "credentials")

  return yield* Effect.forEach(injections, (injection) =>
    Effect.map(store.resolve(injection.secret), (authorization): Credential => ({
      hosts: injection.hosts,
      authorization,
      header: injection.header
    }))
  )
})

const planLimit = (name: SandboxName, limit: Option.Option<Limit>) =>
  Option.match(limit, {
    onNone: () => noStep,
    onSome: (found) => Effect.map(service(Limits, name, "limits"), (enforcer) => enforcer.apply(name, found))
  })

const planReadOnly = (name: SandboxName, paths: ReadonlyArray<string>) =>
  Array.isReadonlyArrayNonEmpty(paths)
    ? Effect.map(service(ReadOnlyPaths, name, "read-only paths"), (enforcer) => enforcer.apply(name, paths))
    : noStep

const resolveHeld = (name: SandboxName, held: ReadonlyArray<Held>) =>
  Effect.flatMap(service(Credentials, name, "credentials"), (store) =>
    Effect.forEach(held, (one) =>
      Effect.map(store.resolve(one.secret), (value): SecretFile => ({ path: one.path, value }))
    )
  )

const planSecretFiles = (name: SandboxName, held: ReadonlyArray<Held>) =>
  Array.isReadonlyArrayNonEmpty(held)
    ? Effect.map(
        Effect.all({ files: service(SecretFiles, name, "secret files"), resolved: resolveHeld(name, held) }),
        ({ files, resolved }) => files.deliver(name, resolved)
      )
    : noStep

export type Provision<C> = {
  readonly name: SandboxName
  readonly context: C
  readonly fresh: boolean
}

const provisioned = Effect.fn("Environment.provision")(function* <C>(placed: AnyPlaced<C>, options: Provision<C>) {
  const { box, environment } = placed
  yield* Effect.annotateCurrentSpan({ "box.name": options.name, "box.needs": needs(placed).join(",") })
  const credentials = yield* planInjections(options.name, environment.egress.injections)
  const applyLimit = yield* planLimit(options.name, environment.limit)
  const applyReadOnly = yield* planReadOnly(options.name, box.readOnly)
  const deliverSecrets = yield* planSecretFiles(options.name, box.held)

  const sandbox = yield* Sandbox.make({
    name: options.name,
    spec: box.spec,
    policy: environment.egress.policy,
    context: options.context,
    credentials,
    fresh: options.fresh
  })

  yield* applyLimit
  yield* applyReadOnly
  yield* deliverSecrets

  return sandbox
})

type Provisioned = ReturnType<typeof provisioned>

export const provision = <R, C>(
  placed: Placed<R, C>,
  options: Provision<C>
): Effect.Effect<Effect.Success<Provisioned>, Effect.Error<Provisioned>, R | Effect.Services<Provisioned>> =>
  provisioned(placed, options)
