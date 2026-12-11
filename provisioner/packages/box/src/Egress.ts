import { type CredentialHeader, Policy } from "@tether/ward"
import { Pipeable } from "effect"
import type { Credentials, EgressProxy, SecretName } from "./Needs.ts"

export type Injection = {
  readonly hosts: ReadonlyArray<string>
  readonly secret: SecretName
  readonly header: CredentialHeader
}

export type Egress<R, C> = Pipeable.Pipeable & {
  readonly policy: Policy.Policy<C>
  readonly injections: ReadonlyArray<Injection>
  readonly "~requires"?: (_: never) => R
}

export type AnyEgress<C> = Omit<Egress<never, C>, "~requires">

export const proxy: Egress<EgressProxy, Policy.NoContext> = {
  ...Pipeable.Prototype,
  policy: Policy.make({}),
  injections: []
}

export const rules =
  <C>(added: Policy.Policy<C>) =>
  <R, C0>(egress: Egress<R, C0>): Egress<R, C0 & C> => ({
    ...egress,
    policy: Policy.combine<C0 & C>(egress.policy, added)
  })

export const allow = <C>(hosts: ReadonlyArray<string>, match: Policy.Match<C>) =>
  rules(Policy.make<C>({ intercept: hosts, rules: [Policy.allow(match)] }))

export const tunnel = (...hosts: ReadonlyArray<string>) => rules(Policy.make<Policy.NoContext>({ tunnel: hosts }))

export const inject =
  (hosts: ReadonlyArray<string>, secret: SecretName, header: CredentialHeader = "authorization") =>
  <R, C>(egress: Egress<R, C>): Egress<R | Credentials, C> => ({
    ...egress,
    injections: [...egress.injections, { hosts, secret, header }]
  })
