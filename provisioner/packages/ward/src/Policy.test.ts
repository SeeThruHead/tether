import { describe, expect, it } from "@effect/vitest"
import * as GitHub from "./GitHub.ts"
import * as Http from "./Http.ts"
import { type Call, allow, combine, decide, deny, make, refusal, render, route } from "./Policy.ts"

type Run = { readonly branch: string }

const encoder = new TextEncoder()

const call = (method: string, path: string, body = ""): Call => ({
  host: "api.github.com",
  method,
  path,
  headers: {},
  body: encoder.encode(body)
})

const mutation = call("POST", "/graphql", JSON.stringify({ query: "mutation { createPullRequest(input: {}) { id } }" }))

const query = call("POST", "/graphql", JSON.stringify({ query: "query { viewer { login } }" }))

const reads = make<Run>({ intercept: ["api.github.com"], rules: [allow(Http.any(Http.reads, GitHub.query))] })

const noPullRequests = make<Run>({
  tunnel: ["registry.npmjs.org"],
  rules: [deny(GitHub.mutation("createPullRequest"), { because: "tether opens pull requests." })]
})

const policy = combine(reads, noPullRequests)

const run: Run = { branch: "tether/x" }

describe("decide", () => {
  it("allows what an allow rule matches", () => {
    expect(decide(policy, call("GET", "/user"), run)._tag).toBe("Allow")
    expect(decide(policy, query, run)._tag).toBe("Allow")
  })

  it("denies a call that no rule mentions, naming it", () => {
    const verdict = decide(policy, call("DELETE", "/repos/a/b"), run)

    expect(verdict).toMatchObject({
      _tag: "Deny",
      message: { because: expect.stringContaining("DELETE api.github.com/repos/a/b") }
    })
  })

  it("lets a deny win over an allow for the same call", () => {
    const everything = make<Run>({ rules: [allow(() => true)] })

    expect(decide(combine(everything, noPullRequests), mutation, run)).toEqual({
      _tag: "Deny",
      message: { because: "tether opens pull requests." }
    })
  })

  it("builds a deny message from the call and the run", () => {
    const branchy = make<Run>({
      rules: [
        deny(
          () => true,
          (_, context) => ({ because: `only ${context.branch}` })
        )
      ]
    })

    expect(decide(branchy, call("GET", "/"), run)).toEqual({ _tag: "Deny", message: { because: "only tether/x" } })
  })
})

describe("route", () => {
  it.each([
    ["api.github.com", "intercept"],
    ["registry.npmjs.org", "tunnel"],
    ["example.com", "refuse"]
  ])("sends %s to %s", (host, expected) => {
    expect(route(policy, host)).toBe(expected)
  })

  it("allows a listed host on 443 only, and another port only when the policy names that port", () => {
    const ported = make<undefined>({ intercept: ["api.github.com"], tunnel: ["localhost:8443"] })

    expect([
      route(ported, "api.github.com", 443),
      route(ported, "api.github.com", 22),
      route(ported, "localhost", 8443),
      route(ported, "localhost", 443)
    ]).toEqual(["intercept", "refuse", "tunnel", "refuse"])
    expect(refusal("api.github.com", 22).because).toBe("this run may not reach api.github.com:22.")
  })

  it("keeps each host once when policies overlap", () => {
    expect(combine(reads, reads).intercept).toEqual(["api.github.com"])
  })
})

describe("render", () => {
  it("writes the reason, what to do instead and what it is not", () => {
    expect(render({ because: "no.", instead: "use the tool.", notA: "permission problem" })).toBe(
      "Blocked by tether's ward: no. Instead, use the tool. This is not a permission problem."
    )
  })

  it("leaves out the parts a message does not have", () => {
    expect(render({ because: "no." })).toBe("Blocked by tether's ward: no.")
  })

  it("tells the agent a refused host is not a network fault", () => {
    expect(render(refusal("example.com"))).toContain("This is not a network fault")
  })
})
