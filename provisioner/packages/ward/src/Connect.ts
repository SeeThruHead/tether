import { Array, Effect, Option, Result, Schema, String } from "effect"
import type { Socket } from "effect/socket"
import { Base64 } from "effect/encoding"
import { Token } from "./Token.ts"

export type Connect = {
  readonly host: string
  readonly port: number
  readonly token: Option.Option<Token>
}

const Authority = Schema.Struct({ host: Schema.NonEmptyString, port: Schema.FiniteFromString })

const Credentials = Schema.Struct({ encoded: Schema.String })

const connectLine = /^CONNECT (?<host>[^\s:]+):(?<port>\d+) HTTP\/1\.[01]$/

const basicCredentials = /^proxy-authorization:\s*basic\s+(?<encoded>\S+)\s*$/im

const groupsOf = (pattern: RegExp, text: string): Option.Option<Readonly<Record<string, string>>> =>
  Option.flatMap(String.match(pattern)(text), (found) => Option.fromNullishOr(found.groups))

const userOf = (encoded: string): Option.Option<string> =>
  Option.flatMap(Result.getSuccess(Base64.decodeString(encoded)), (text) => Array.head(String.split(":")(text)))

const tokenOf = (head: string): Option.Option<Token> =>
  groupsOf(basicCredentials, head).pipe(
    Option.flatMap(Schema.decodeUnknownOption(Credentials)),
    Option.flatMap((credentials) => userOf(credentials.encoded)),
    Option.flatMap(Schema.decodeUnknownOption(Token))
  )

export const parse = (head: string): Option.Option<Connect> =>
  groupsOf(connectLine, Array.headNonEmpty(String.split("\r\n")(head))).pipe(
    Option.flatMap(Schema.decodeUnknownOption(Authority)),
    Option.map((authority) => ({ ...authority, token: tokenOf(head) }))
  )

export const response = (status: string, text: string): string =>
  `HTTP/1.1 ${status}\r\ncontent-type: text/plain\r\ncontent-length: ${new TextEncoder().encode(text).length}\r\nconnection: close\r\n\r\n${text}`

export const challenge =
  'HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="tether ward"\r\nconnection: close\r\ncontent-length: 0\r\n\r\n'

export const established = "HTTP/1.1 200 Connection Established\r\n\r\n"

const concat = (left: Uint8Array, right: ReadonlyArray<Uint8Array>): Uint8Array =>
  Uint8Array.from([...left, ...Array.flatMap(right, (chunk) => [...chunk])])

const headEnd = "\r\n\r\n"

const readFrom = (
  pull: Effect.Effect<Array.NonEmptyReadonlyArray<Uint8Array>, Socket.SocketError>,
  seen: Uint8Array
): Effect.Effect<{ readonly head: string; readonly rest: Uint8Array }, Socket.SocketError> =>
  Effect.flatMap(pull, (chunks) => {
    const all = concat(seen, chunks)
    const text = new TextDecoder("latin1").decode(all)

    return Option.match(String.indexOf(headEnd)(text), {
      onNone: () => readFrom(pull, all),
      onSome: (end) => Effect.succeed({ head: String.slice(0, end)(text), rest: all.subarray(end + headEnd.length) })
    })
  })

export const readHead = (pull: Effect.Effect<Array.NonEmptyReadonlyArray<Uint8Array>, Socket.SocketError>) =>
  readFrom(pull, new Uint8Array())
