import { describe, expect, it } from "@effect/vitest"
import { Policy } from "@tether/ward"
import { String } from "effect"
import { codingWithNode } from "./boxes.ts"
import { type Run, standard } from "./policies.ts"

const run: Run = { branch: "tether/x" }

const encoder = new TextEncoder()

const call = (host: string, method: string, path: string, body = ""): Policy.Call => ({
  host,
  method,
  path,
  headers: {},
  body: encoder.encode(body)
})

const push = (ref: string) => {
  const command = `${String.repeat(40)("0")} ${String.repeat(40)("1")} ${ref}\0 report-status\n`

  return call(
    "github.com",
    "POST",
    "/o/r/git-receive-pack",
    `${String.padStart(4, "0")((command.length + 4).toString(16))}${command}0000`
  )
}

const graphql = (query: string) => call("api.github.com", "POST", "/graphql", JSON.stringify({ query }))

const verdict = (c: Policy.Call) => Policy.decide(standard, c, run)

describe("the standard policy", () => {
  it("lets a run read GitHub and fetch with git", () => {
    expect(verdict(call("api.github.com", "GET", "/user"))._tag).toBe("Allow")
    expect(verdict(graphql("query { viewer { login } }"))._tag).toBe("Allow")
    expect(verdict(call("github.com", "POST", "/o/r/git-upload-pack"))._tag).toBe("Allow")
  })

  it("lets a run push only to its own branch, and says which branch that is", () => {
    expect(verdict(push("refs/heads/tether/x"))._tag).toBe("Allow")
    expect(verdict(push("refs/heads/main"))).toMatchObject({
      _tag: "Deny",
      message: { because: "this run pushes only to its own branch, tether/x." }
    })
  })

  it("sends pull requests, reviews and merges elsewhere", () => {
    expect(verdict(graphql("mutation { createPullRequest(input: {}) { id } }"))).toMatchObject({
      message: { instead: "call the openPullRequest tool with a title and a body." }
    })
    expect(verdict(graphql("mutation { mergePullRequest(input: {}) { id } }"))).toMatchObject({
      message: { instead: "finish your work, then say the pull request is ready." }
    })
  })

  it("decrypts GitHub, tunnels the package mirrors and refuses the rest", () => {
    expect(["api.github.com", "registry.npmjs.org", "example.com"].map((host) => Policy.route(standard, host))).toEqual(
      ["intercept", "tunnel", "refuse"]
    )
  })
})

describe("boxes", () => {
  it("layers node on top of the coding box", () => {
    expect(codingWithNode.packages).toEqual(["bash", "curl", "gh", "git", "nodejs", "npm"])
    expect(codingWithNode.env).toEqual({ GH_TOKEN: "held-by-the-ward" })
  })
})
