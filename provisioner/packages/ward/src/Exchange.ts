import { Array, Option, Redacted } from "effect"
import { type Headers, HttpServerResponse } from "effect/http"
import * as Git from "./Git.ts"
import { type Call, type Message, render } from "./Policy.ts"

export type CredentialHeader = "authorization" | "x-api-key"

export type Injected = { readonly header: CredentialHeader; readonly value: Redacted.Redacted }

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

const boxCredentials = ["authorization", "cookie", "x-api-key"]

export const outbound = (headers: Headers.Headers, credential: Option.Option<Injected>, reading: boolean) => {
  const forwarded = without(headers, reading ? notForwarded : [...notForwarded, ...boxCredentials])

  return Option.match(credential, {
    onNone: () => forwarded,
    onSome: (injected) => ({ ...forwarded, [injected.header]: Redacted.value(injected.value) })
  })
}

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
