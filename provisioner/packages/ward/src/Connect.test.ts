import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import * as Connect from "./Connect.ts"
import { Token } from "./Token.ts"

const basic = (text: string) => `Basic ${btoa(text)}`

describe("parse", () => {
  it("reads the host, port and the box's token", () => {
    expect(
      Connect.parse(`CONNECT github.com:443 HTTP/1.1\r\nProxy-Authorization: ${basic("tok:ward")}\r\nHost: github.com`)
    ).toEqual(Option.some({ host: "github.com", port: 443, token: Option.some(Token.make("tok")) }))
  })

  it("has no token without proxy credentials", () => {
    expect(Connect.parse("CONNECT github.com:443 HTTP/1.1")).toEqual(
      Option.some({ host: "github.com", port: 443, token: Option.none() })
    )
  })

  it("is nothing without a port, which CONNECT always carries", () => {
    expect(Connect.parse("CONNECT github.com HTTP/1.1")).toEqual(Option.none())
  })

  it("has no token when the credentials are not base64", () => {
    expect(Connect.parse("CONNECT a:1 HTTP/1.1\r\nProxy-Authorization: Basic %%%")).toEqual(
      Option.some({ host: "a", port: 1, token: Option.none() })
    )
  })

  it("ignores credentials that are not basic", () => {
    expect(Connect.parse("CONNECT a:1 HTTP/1.1\r\nproxy-authorization: Bearer x")).toEqual(
      Option.some({ host: "a", port: 1, token: Option.none() })
    )
  })

  it("is nothing for a request that is not CONNECT", () => {
    expect(Connect.parse("GET http://a/ HTTP/1.1")).toEqual(Option.none())
    expect(Connect.parse("")).toEqual(Option.none())
  })
})

describe("response", () => {
  it("closes the connection and counts the body in bytes", () => {
    expect(Connect.response("403 Forbidden", "né")).toBe(
      "HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\ncontent-length: 3\r\nconnection: close\r\n\r\nné"
    )
  })
})
