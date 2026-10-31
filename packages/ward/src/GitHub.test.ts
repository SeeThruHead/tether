import { describe, expect, it } from "@effect/vitest"
import * as GitHub from "./GitHub.ts"
import type { Call } from "./Policy.ts"

const graphql = (body: string, method = "POST"): Call => ({
  host: "api.github.com",
  method,
  path: "/graphql",
  headers: {},
  body: new TextEncoder().encode(body)
})

const asking = (query: string) => graphql(JSON.stringify({ query }))

describe("GitHub GraphQL", () => {
  it("tells a query from a mutation", () => {
    expect(GitHub.query(asking("query { viewer { login } }"), undefined)).toBe(true)
    expect(GitHub.query(asking("  mutation { x }"), undefined)).toBe(false)
  })

  it("matches a mutation by the field it calls", () => {
    const create = asking(
      "mutation PullRequestCreate($input: CreatePullRequestInput!) { createPullRequest(input: $input) { id } }"
    )

    expect(GitHub.mutation("createPullRequest")(create, undefined)).toBe(true)
    expect(GitHub.mutation("mergePullRequest")(create, undefined)).toBe(false)
  })

  it("matches nothing that is not a GraphQL request", () => {
    expect(GitHub.query(graphql("not json"), undefined)).toBe(false)
    expect(
      GitHub.mutation("createPullRequest")(
        graphql(JSON.stringify({ query: "mutation { createPullRequest }" }), "GET"),
        undefined
      )
    ).toBe(false)
  })
})
