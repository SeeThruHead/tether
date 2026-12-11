import { Array, Data, Option, Predicate, String } from "effect"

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

export type Verdict = Data.TaggedEnum<{
  Allow: {}
  Deny: { readonly message: Message }
}>

export const Verdict = Data.taggedEnum<Verdict>()

export type Match<C> = (call: Call, context: C) => boolean

export type CallMatch = (call: Call) => boolean

export type NoContext = {}

export const noContext: NoContext = {}

export type Rule<C> = (call: Call, context: C) => Option.Option<Verdict>

export type Route = "intercept" | "tunnel" | "refuse"

export type Policy<C> = {
  readonly intercept: ReadonlyArray<string>
  readonly tunnel: ReadonlyArray<string>
  readonly rules: ReadonlyArray<Rule<C>>
}

export const allowed: Verdict = Verdict.Allow()

export const denied = (message: Message): Verdict => Verdict.Deny({ message })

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

const isDeny = Verdict.$is("Deny")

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

export const httpsPort = 443

const names = (hosts: ReadonlyArray<string>, host: string, port: number): boolean => {
  if (Array.contains(hosts, `${host}:${port}`)) return true

  return port === httpsPort && Array.contains(hosts, host)
}

export const hostOf = (entry: string): string => String.split(":")(entry)[0] ?? entry

export const route = <C>(policy: Policy<C>, host: string, port: number = httpsPort): Route => {
  if (names(policy.intercept, host, port)) return "intercept"

  if (names(policy.tunnel, host, port)) return "tunnel"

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

const shown = (host: string, port: number) => (port === httpsPort ? host : `${host}:${port}`)

export const refusal = (host: string, port: number = httpsPort): Message => ({
  because: `this run may not reach ${shown(host, port)}.`,
  instead: "work with the hosts the run allows, or stop and tell the user which host you needed and why.",
  notA: "network fault; retrying will not help"
})
