import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { Forges } from "./Forge.ts"

const config = { api: "http://forge.test", cloneBase: "https://forge.test", token: Effect.succeed(Redacted.make("t")) }

const answering = (status: number) =>
  HttpClient.make((request) =>
    Effect.succeed(HttpClientResponse.fromWeb(request, new Response('{"message":"no"}', { status })))
  )

const dropping = HttpClient.make((request) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, cause: new Error("ECONNRESET") })
    })
  )
)

const readLabels = (client: HttpClient.HttpClient) =>
  Effect.gen(function* () {
    return yield* Effect.flip((yield* Forges).get("gitea").labels({ owner: "sth", repo: "tether" }))
  }).pipe(
    Effect.provide(
      Forges.layer({ gitea: config, github: config }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)))
    )
  )

describe("a forge call that fails", () => {
  it.effect(
    "says whether trying again could help: a dropped connection, a 5xx or a 429 can; any other 4xx, or a body it cannot read, cannot",
    () =>
      Effect.gen(function* () {
        const failures = yield* Effect.forEach(
          [answering(502), answering(429), answering(404), dropping, answering(200)],
          readLabels
        )

        expect(failures.map((failure) => [failure.status, failure.retryable])).toEqual([
          [502, true],
          [429, true],
          [404, false],
          [null, true],
          [null, false]
        ])
        expect(failures[0]?.message).toContain("gitea could not list labels")
      })
  )
})

describe("listing open issues", () => {
  it.effect("keeps Gitea's issues, which carry a null pull_request, and drops its pull requests", () =>
    Effect.gen(function* () {
      const rows = [
        { number: 6, title: "Codex findings on main", user: { login: "tether-bot" }, pull_request: null },
        { number: 7, title: "A pull request", user: { login: "sth" }, pull_request: { merged: false } },
        { number: 8, title: "GitHub style", user: { login: "sth" } }
      ]

      const client = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(JSON.stringify(rows), { status: 200 })))
      )

      const issues = yield* Effect.gen(function* () {
        return yield* (yield* Forges).get("gitea").openIssues({ owner: "sth", repo: "tether" })
      }).pipe(
        Effect.provide(
          Forges.layer({ gitea: config, github: config }).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, client))
          )
        )
      )

      expect(issues.map((issue) => issue.number)).toEqual([6, 8])
    })
  )
})
