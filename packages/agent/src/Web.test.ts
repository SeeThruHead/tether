import { describe, expect, it } from "@effect/vitest"
import { Option, String } from "effect"
import { hostOf, nextHop, permitted, readable, refusal } from "./Web.ts"

const reading = { allow: ["effect.website", "*.effect.website"], limit: 40 }

describe("Web", () => {
  it("reads only https pages on the reading list, exact or by subdomain", () => {
    expect(permitted("https://effect.website/docs", reading)).toEqual(Option.some("effect.website"))
    expect(permitted("https://Docs.Effect.Website/x", reading)).toEqual(Option.some("docs.effect.website"))
    expect(permitted("https://evil.example/effect.website", reading)).toEqual(Option.none())
    expect(permitted("http://effect.website/", reading)).toEqual(Option.none())
    expect(hostOf("not a url")).toEqual(Option.none())
  })

  it("tells the agent what it may read instead", () => {
    expect(refusal("https://evil.example", reading)).toContain(
      "You may read https pages on: effect.website, *.effect.website."
    )
  })

  it("turns a page into plain text without scripts or styles and cuts it at the limit", () => {
    const page =
      "<html><style>a{}</style><script>alert(1)</script><h1>Layers</h1><p>Build &amp; provide&nbsp;them</p></html>"

    expect(readable(page, 100)).toBe("Layers\nBuild & provide them")
    expect(readable(`<p>${String.repeat(50)("x")}</p>`, 40)).toBe(`${String.repeat(40)("x")}\n… (10 more characters)`)
  })

  it("follows a redirect only to a page on the reading list", () => {
    expect(nextHop("https://effect.website/docs/x/", "/docs/x", reading)).toEqual(
      Option.some("https://effect.website/docs/x")
    )
    expect(nextHop("https://effect.website/a", "https://evil.example/", reading)).toEqual(Option.none())
    expect(nextHop("https://effect.website/a", null, reading)).toEqual(Option.none())
    expect(nextHop("https://effect.website/a", "http://[bad", reading)).toEqual(Option.none())
  })
})
