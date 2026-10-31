import { Array, Option, Predicate } from "effect"

export type Call = {
  readonly host: string
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
}

export type Message = {
  readonly because: string
  readonly instead?: string
  readonly notA?: string
}

export type Verdict = { readonly _tag: "Allow" } | { readonly _tag: "Deny"; readonly message: Message }

export type Match<C> = (call: Call, context: C) => boolean

export type Rule<C> = (call: Call, context: C) => Option.Option<Verdict>

export type Route = "intercept" | "tunnel" | "refuse"

export type Policy<C> = {
  readonly intercept: ReadonlyArray<string>
  readonly tunnel: ReadonlyArray<string>
  readonly rules: ReadonlyArray<Rule<C>>
}

export const allowed: Verdict = { _tag: "Allow" }

export const denied = (message: Message): Verdict => ({ _tag: "Deny", message })

export const allow =
  <C>(match: Match<C>): Rule<C> =>
  (call, context) =>
    match(call, context) ? Option.some(allowed) : Option.none()

export const deny =
  <C>(match: Match<C>, message: Message | ((call: Call, context: C) => Message)): Rule<C> =>
  (call, context) => {
    if (!match(call, context)) return Option.none()

    return Option.some(denied(Predicate.isFunction(message) ? message(call, context) : message))
  }

export const make = <C>(parts: Partial<Policy<C>>): Policy<C> => ({
  intercept: parts.intercept ?? [],
  tunnel: parts.tunnel ?? [],
  rules: parts.rules ?? []
})

export const combine = <C>(...policies: ReadonlyArray<Policy<C>>): Policy<C> => ({
  intercept: Array.dedupe(Array.flatMap(policies, (policy) => policy.intercept)),
  tunnel: Array.dedupe(Array.flatMap(policies, (policy) => policy.tunnel)),
  rules: Array.flatMap(policies, (policy) => policy.rules)
})

const isDeny = (verdict: Verdict): boolean => verdict._tag === "Deny"

const unlisted = (call: Call): Verdict =>
  denied({
    because: `${call.method} ${call.host}${call.path} is not on this run's list of allowed calls.`,
    instead: "use a tether tool for this, or stop and tell the user what you needed and why."
  })

export const decide = <C>(policy: Policy<C>, call: Call, context: C): Verdict => {
  const verdicts = Array.getSomes(Array.map(policy.rules, (rule) => rule(call, context)))

  return Array.findFirst(verdicts, isDeny).pipe(
    Option.orElse(() => Array.head(verdicts)),
    Option.getOrElse(() => unlisted(call))
  )
}

export const route = <C>(policy: Policy<C>, host: string): Route => {
  if (Array.contains(policy.intercept, host)) return "intercept"
  if (Array.contains(policy.tunnel, host)) return "tunnel"

  return "refuse"
}

export const render = (message: Message): string =>
  Array.join(
    [
      `Blocked by tether's ward: ${message.because}`,
      ...(message.instead === undefined ? [] : [`Instead, ${message.instead}`]),
      ...(message.notA === undefined ? [] : [`This is not a ${message.notA}.`])
    ],
    " "
  )

export const refusal = (host: string): Message => ({
  because: `this run may not reach ${host}.`,
  instead: "work with the hosts the run allows, or stop and tell the user which host you needed and why.",
  notA: "network fault; retrying will not help"
})
