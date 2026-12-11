import { Array, Option, pipe, String } from "effect"

export type Reading = { readonly allow: ReadonlyArray<string>; readonly limit: number }

const matches = (host: string) => (pattern: string) =>
  String.startsWith("*.")(pattern) ? String.endsWith(String.slice(1)(pattern))(host) : host === pattern

export const hostOf = (url: string): Option.Option<string> =>
  Option.flatMap(Option.liftThrowable(() => new URL(url))(), (parsed) =>
    parsed.protocol === "https:" ? Option.some(String.toLowerCase(parsed.hostname)) : Option.none()
  )

export const permitted = (url: string, reading: Reading): Option.Option<string> =>
  Option.filter(hostOf(url), (host) => Array.some(reading.allow, matches(host)))

export const mostHops = 5

export const nextHop = (from: string, location: string | null, reading: Reading): Option.Option<string> =>
  Option.flatMap(Option.fromNullishOr(location), (target) =>
    Option.flatMap(Option.liftThrowable(() => new URL(target, from).href)(), (url) =>
      Option.as(permitted(url, reading), url)
    )
  )

export const refusal = (url: string, reading: Reading): string =>
  [
    `Not read: ${url} is not on this run's reading list.`,
    `You may read https pages on: ${Array.join(reading.allow, ", ")}.`,
    "This is not a network problem and not a permission you can ask for; pick a page on the list or work without it."
  ].join(" ")

const entities: ReadonlyArray<readonly [RegExp, string]> = [
  [/&nbsp;/g, " "],
  [/&amp;/g, "&"],
  [/&lt;/g, "<"],
  [/&gt;/g, ">"],
  [/&quot;/g, '"'],
  [/&#39;/g, "'"]
]

const blocks = [
  [/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " "],
  [/<\/(p|div|li|h[1-6]|tr|pre|br)>/gi, "\n"],
  [/<[^>]+>/g, " "]
] as const

const replaceAll = (text: string, rules: ReadonlyArray<readonly [RegExp, string]>) =>
  rules.reduce((current, [pattern, replacement]) => String.replace(pattern, replacement)(current), text)

const tidy = (text: string): string =>
  pipe(
    String.split("\n")(text),
    Array.map((line) => pipe(line, String.replace(/\s+/g, " "), String.trim)),
    Array.filter(String.isNonEmpty),
    Array.join("\n")
  )

export const readable = (html: string, limit: number): string => {
  const text = tidy(replaceAll(replaceAll(html, blocks), entities))

  return text.length > limit ? `${String.slice(0, limit)(text)}\n… (${text.length - limit} more characters)` : text
}
