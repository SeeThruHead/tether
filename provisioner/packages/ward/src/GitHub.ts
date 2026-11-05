import { Array, Option, Schema, String } from "effect"
import type { Call, Match } from "./Policy.ts"

const GraphqlBody = Schema.fromJsonString(Schema.Struct({ query: Schema.String }))

const decodeBody = Schema.decodeUnknownOption(GraphqlBody)

const isGraphql = (call: Call): boolean => call.method === "POST" && call.path === "/graphql"

const queryOf = (call: Call): Option.Option<string> =>
  isGraphql(call) ? Option.map(decodeBody(new TextDecoder().decode(call.body)), (body) => body.query) : Option.none()

const isMutation = (query: string): boolean => String.startsWith("mutation")(String.trimStart(query))

const names = (query: string, field: string): boolean => new RegExp(`\\b${field}\\b`).test(query)

export const query: Match<unknown> = (call) =>
  Option.match(queryOf(call), { onNone: () => false, onSome: (text) => !isMutation(text) })

export const mutation =
  (...fields: ReadonlyArray<string>): Match<unknown> =>
  (call) =>
    Option.match(queryOf(call), {
      onNone: () => false,
      onSome: (text) => isMutation(text) && Array.some(fields, (field) => names(text, field))
    })

export const hosts = ["api.github.com", "github.com", "codeload.github.com", "objects.githubusercontent.com"]
