import { describe, expect, it } from "@effect/vitest"
import { Option, String } from "effect"
import * as Git from "./Git.ts"
import type { Call } from "./Policy.ts"

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const pkt = (text: string) => `${String.padStart(4, "0")((text.length + 4).toString(16))}${text}`

const zero = "0000000000000000000000000000000000000000"
const head = "1111111111111111111111111111111111111111"

const receivePack = (body: string): Call => ({
  host: "github.com",
  method: "POST",
  path: "/o/r/git-receive-pack",
  headers: {},
  body: encoder.encode(body)
})

const sideband = receivePack(
  `${pkt(`shallow ${head}\n`)}${pkt(`${zero} ${head} refs/heads/main\0 report-status side-band-64k agent=git\n`)}0000PACK`
)

const plain = receivePack(`${pkt(`${zero} ${head} refs/heads/main\0 report-status\n`)}0000`)

const ownBranch = Git.pushes<{ readonly branch: string }>((push, run) =>
  push.refs.every((ref) => ref === Git.branch(run.branch))
)

describe("pushOf", () => {
  it("reads the refs and capabilities, skipping shallow lines", () => {
    expect(Git.pushOf(sideband)).toEqual(
      Option.some({ refs: ["refs/heads/main"], capabilities: ["report-status", "side-band-64k", "agent=git"] })
    )
  })

  it("is nothing for a call that is not a push", () => {
    expect(Git.pushOf({ ...sideband, path: "/o/r/git-upload-pack" })).toEqual(Option.none())
  })

  it("reads a body that ends without a flush", () => {
    expect(Git.pushOf(receivePack(pkt(`${zero} ${head} refs/heads/x\n`)))).toEqual(
      Option.some({ refs: ["refs/heads/x"], capabilities: [] })
    )
  })

  it("has no capabilities when no line carries them", () => {
    expect(Git.pushOf(receivePack(`${pkt(`${zero} ${head} refs/heads/x\n`)}0000`))).toEqual(
      Option.some({ refs: ["refs/heads/x"], capabilities: [] })
    )
  })
})

describe("matches", () => {
  it("matches a push by what it pushes", () => {
    expect(ownBranch(sideband, { branch: "main" })).toBe(true)
    expect(ownBranch(sideband, { branch: "tether/x" })).toBe(false)
    expect(ownBranch({ ...sideband, method: "GET" }, { branch: "main" })).toBe(false)
  })

  it("treats upload-pack as a fetch", () => {
    expect(Git.fetches({ ...sideband, path: "/o/r/git-upload-pack" }, undefined)).toBe(true)
    expect(Git.fetches(sideband, undefined)).toBe(false)
  })
})

describe("refusal", () => {
  const message = { because: "own branch only." }

  it("sends the message on band 2 and the rejection on band 1 when git asked for side-band", () => {
    const body = decoder.decode(Git.refusal(Option.getOrThrow(Git.pushOf(sideband)), message))

    expect(body).toContain("\u0002Blocked by tether's ward: own branch only.\n")
    expect(body).toContain("\u0001")
    expect(body).toContain("ng refs/heads/main blocked by tether's ward\n")
    expect(String.endsWith("0000")(body)).toBe(true)
  })

  it("sends a bare report when git did not ask for side-band", () => {
    expect(decoder.decode(Git.refusal(Option.getOrThrow(Git.pushOf(plain)), message))).toBe(
      `${pkt("unpack ok\n")}${pkt("ng refs/heads/main blocked by tether's ward\n")}0000`
    )
  })
})
