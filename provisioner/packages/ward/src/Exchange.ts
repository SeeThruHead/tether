import { Array, Option, Redacted } from "effect"
import { type Headers, HttpServerResponse } from "effect/http"
import * as Git from "./Git.ts"
import { type Call, type Message, render } from "./Policy.ts"

const notForwarded = [
  "host",
  "connection",
  "proxy-authorization",
  "content-length",
  "accept-encoding",
  "transfer-encoding"
]

const notReturned = ["content-length", "content-encoding", "transfer-encoding", "connection"]

const without = (headers: Headers.Headers, names: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !Array.contains(names, name)))

const boxCredentials = ["authorization", "cookie"]

export const outbound = (headers: Headers.Headers, authorization: Option.Option<Redacted.Redacted>, reading: boolean) =>
  Option.match(authorization, {
    onNone: () => without(headers, reading ? notForwarded : [...notForwarded, ...boxCredentials]),
    onSome: (value) => ({ ...without(headers, notForwarded), authorization: Redacted.value(value) })
  })

export const inbound = (headers: Headers.Headers) => without(headers, notReturned)

export const denial = (call: Call, message: Message) =>
  Option.match(Git.pushOf(call), {
    onNone: () => HttpServerResponse.jsonUnsafe({ message: render(message) }, { status: 403 }),
    onSome: (push) =>
      HttpServerResponse.uint8Array(Git.refusal(push, message), {
        status: 200,
        contentType: "application/x-git-receive-pack-result"
      })
  })
