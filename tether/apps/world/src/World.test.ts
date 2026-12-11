import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Ref, Schema, String } from "effect"
import { HttpBody, HttpClient, HttpClientError, HttpClientResponse, HttpRouter } from "effect/http"
import { Apis } from "./Apis.ts"
import { HelpCenter } from "./HelpCenter.ts"
import { Page } from "./Page.ts"
import { Scenarios } from "./Scenarios.ts"
import { State, World, initial } from "./World.ts"

type Delivery = { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly body: string }

const decoder = new TextDecoder()

const Json = Schema.fromJsonString(Schema.Unknown)

const parse = (text: string) =>
  Schema.decodeEffect(Schema.fromJsonString(Schema.Any))(text).pipe(Effect.orElseSucceed(() => null))

const harnessAt = Effect.fnUntraced(function* (tetherUrl: string, world: Layer.Layer<World> = World.layer) {
  const deliveries = yield* Ref.make<ReadonlyArray<Delivery>>([])

  const tether = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make(
      Effect.fnUntraced(function* (request) {
        if (String.includes("down.test")(request.url)) {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, description: "connection refused" })
          })
        }

        const body = request.body instanceof HttpBody.Uint8Array ? decoder.decode(request.body.body) : ""
        yield* Ref.update(deliveries, (all) => [...all, { url: request.url, headers: request.headers, body }])

        return HttpClientResponse.fromWeb(
          request,
          new Response(String.endsWith("/hooks/github")(request.url) ? "202 labelling started: abc" : "nope", {
            status: String.endsWith("/broken")(request.url) ? 500 : 202
          })
        )
      })
    )
  )

  const app = Layer.mergeAll(Apis, HelpCenter, Page, Scenarios({ tether: tetherUrl, secret: "s3cret" }))
  const services = yield* Layer.build(Layer.merge(world, tether))
  const { handler, dispose } = HttpRouter.toWebHandler(app, { disableLogger: true })
  yield* Effect.addFinalizer(() => Effect.promise(dispose))

  const call = Effect.fnUntraced(function* (method: string, path: string, body?: unknown) {
    const encoded = body === undefined ? undefined : yield* Schema.encodeEffect(Json)(body).pipe(Effect.orDie)

    const response = yield* Effect.promise(() =>
      handler(
        new Request(`http://world.test${path}`, {
          method,
          ...(encoded === undefined ? {} : { body: encoded, headers: { "content-type": "application/json" } })
        }),
        services
      )
    )

    const text = yield* Effect.promise(() => response.text())
    const json = yield* parse(text)

    return { status: response.status, text, json: () => json }
  })

  return { call, deliveries: Ref.get(deliveries), services }
})

const harness = harnessAt("http://tether.test")

describe("the fake world", () => {
  it.live("opens a pull request, signs the webhook like GitHub, and serves the PR through its API", () =>
    Effect.gen(function* () {
      const { call, deliveries } = yield* harness
      const opened = (yield* call("POST", "/scenarios/github-pr", { branch: "docs/usage" })).json()
      const [delivery] = yield* deliveries
      const pull = (yield* call("GET", `/github/repos/acme/shop/pulls/${opened.number}`)).json()
      const files = (yield* call("GET", `/github/repos/acme/shop/pulls/${opened.number}/files`)).json()
      const listed = (yield* call("GET", "/github/repos/acme/shop/pulls")).json()
      const labels = (yield* call("GET", "/github/repos/acme/shop/labels")).json()

      expect(opened.tether).toBe("202 202 labelling started: abc")
      expect(delivery?.url).toBe("http://tether.test/hooks/github")
      expect(delivery?.headers["x-github-event"]).toBe("pull_request")
      expect(delivery?.headers["x-hub-signature-256"]).toMatch(/^sha256=[0-9a-f]{64}$/)
      const payload = yield* parse(delivery?.body ?? "{}")
      expect(payload).toMatchObject({ action: "opened" })
      expect(pull.head.ref).toBe("docs/usage")
      expect(files.map((file: { filename: string }) => file.filename)).toEqual(["README.md", "test/cart.test.ts"])
      expect(listed).toHaveLength(1)
      expect(labels[0]).toEqual({ id: 1, name: "bug", description: "Something is broken" })
    }).pipe(Effect.scoped)
  )

  it.live("takes labels and comments from tether and says what it does not have", () =>
    Effect.gen(function* () {
      const { call } = yield* harness
      const opened = (yield* call("POST", "/scenarios/github-pr", {})).json()
      yield* call("POST", `/github/repos/acme/shop/issues/${opened.number}/labels`, { labels: ["bug", "risky"] })
      yield* call("POST", `/github/repos/acme/shop/issues/${opened.number}/comments`, { body: "labelled" })
      const pull = (yield* call("GET", `/github/repos/acme/shop/pulls/${opened.number}`)).json()
      const state = (yield* call("GET", "/state")).json()
      const missingRepo = yield* call("GET", "/github/repos/acme/nope/pulls")
      const missingLabels = yield* call("GET", "/github/repos/acme/nope/labels")
      const missingPull = yield* call("GET", "/github/repos/acme/shop/pulls/9")
      const missingFiles = yield* call("GET", "/github/repos/acme/shop/pulls/9/files")
      const malformed = yield* call("POST", `/github/repos/acme/shop/issues/${opened.number}/labels`, { nope: 1 })

      expect(pull.labels).toEqual([{ name: "bug" }, { name: "risky" }])
      expect(state.repos[0].pulls[0].comments[0].body).toBe("labelled")
      expect(state.repos[0].pulls[0].title).toBe("Keep money in integer cents")
      expect([missingRepo.status, missingLabels.status, missingPull.status, missingFiles.status]).toEqual([
        404, 404, 404, 404
      ])
      expect(malformed.status).toBe(400)
    }).pipe(Effect.scoped)
  )

  it.live("delivers a Slack mention and a Discord message, and takes replies and reactions back", () =>
    Effect.gen(function* () {
      const { call, deliveries } = yield* harness
      const slack = (yield* call("POST", "/scenarios/slack-mention", { text: "hi", author: "ann" })).json()
      const discord = (yield* call("POST", "/scenarios/discord-mention")).json()
      yield* call("POST", "/slack/api/reactions.add", { channel: "C0ENG", timestamp: slack.id, name: "eyes" })
      yield* call("POST", "/slack/api/reactions.add", { channel: "C0ENG", timestamp: "other", name: "eyes" })

      const posted = (yield* call("POST", "/slack/api/chat.postMessage", {
        channel: "C0ENG",
        thread_ts: slack.id,
        text: "hello"
      })).json()

      yield* call("POST", "/discord/api/v10/channels/4242/typing")
      yield* call("POST", "/discord/api/v10/channels/4242/messages", {
        content: "hey",
        message_reference: { message_id: discord.id }
      })
      yield* call("POST", "/discord/api/v10/channels/4242/messages", { content: "plain" })
      const state = (yield* call("GET", "/state")).json()
      const sent = yield* deliveries

      expect(posted.ok).toBe(true)
      expect(state.slack.map((message: { text: string }) => message.text)).toEqual(["hi", "hello"])
      expect(state.slack[0].reactions).toEqual(["eyes"])
      expect(state.discord.map((message: { thread?: string }) => message.thread)).toEqual([
        undefined,
        discord.id,
        undefined
      ])
      const slackEvent = yield* parse(sent[0]?.body ?? "{}")
      const discordEvent = yield* parse(sent[1]?.body ?? "{}")
      expect(slackEvent).toMatchObject({ event: { type: "app_mention" } })
      expect(discordEvent).toMatchObject({ t: "MESSAGE_CREATE" })
      expect(sent[1]?.headers["authorization"]).toBe("Bearer s3cret")
    }).pipe(Effect.scoped)
  )

  it.live("files a Jira issue and an Intercom conversation and takes tether's updates", () =>
    Effect.gen(function* () {
      const { call } = yield* harness
      const issue = (yield* call("POST", "/scenarios/jira-issue", { summary: "Broken", description: "really" })).json()

      const conversation = (yield* call("POST", "/scenarios/intercom-conversation", {
        text: "help",
        author: "Lee"
      })).json()

      yield* call("PUT", `/jira/rest/api/3/issue/${issue.key}`, {
        fields: { labels: ["bug"], priority: { name: "High" } }
      })
      yield* call("PUT", `/jira/rest/api/3/issue/${issue.key}`, { fields: {} })
      yield* call("POST", `/jira/rest/api/3/issue/${issue.key}/comment`, { body: "triaged" })
      yield* call("POST", `/intercom/conversations/${conversation.id}/reply`, { body: "sorted" })
      const read = (yield* call("GET", `/jira/rest/api/3/issue/${issue.key}`)).json()
      const missing = yield* call("GET", "/jira/rest/api/3/issue/NOPE-1")
      const state = (yield* call("GET", "/state")).json()

      expect(read.fields).toMatchObject({
        summary: "Broken",
        priority: { name: "High" },
        labels: ["bug"],
        status: { name: "Triaged" }
      })
      expect(read.fields.comment.comments[0].body).toBe("triaged")
      expect(missing.status).toBe(404)
      expect(state.conversations[0].parts.map((part: { body: string }) => part.body)).toEqual(["help", "sorted"])
      expect(state.conversations[0].state).toBe("replied")
    }).pipe(Effect.scoped)
  )

  it.live("uses its defaults, shows everything on its page, and resets", () =>
    Effect.gen(function* () {
      const { call } = yield* harness
      yield* call("POST", "/scenarios/github-pr", { branch: "ci/run-tests" })
      yield* call("POST", "/scenarios/github-pr", { branch: "no/such-branch" })
      yield* call("POST", "/scenarios/jira-issue")
      yield* call("POST", "/scenarios/intercom-conversation")
      yield* call("POST", "/scenarios/slack-mention")
      const page = (yield* call("GET", "/")).text
      yield* call("POST", "/scenarios/reset")
      const empty = (yield* call("GET", "/")).text
      const state = (yield* call("GET", "/state")).json()

      expect(page).toContain("Run tests in CI")
      expect(page).toContain("Mid-month upgrade in February charged the wrong amount")
      expect(page).toContain("Priya")
      expect(page).toContain("to tether")
      expect(empty).toContain("no pull requests yet")
      expect(state.events).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.live("answers threads and customer replies, and refuses a reply with no conversation", () =>
    Effect.gen(function* () {
      const { call, deliveries } = yield* harness
      const early = yield* call("POST", "/scenarios/slack-reply", { channel: "C0PROD" })
      const earlyCustomer = yield* call("POST", "/scenarios/intercom-reply")
      const root = (yield* call("POST", "/scenarios/slack-mention", { channel: "C0PROD" })).json()
      yield* call("POST", "/scenarios/slack-reply", { channel: "C0PROD" })
      const discordRoot = (yield* call("POST", "/scenarios/discord-mention")).json()
      yield* call("POST", "/scenarios/discord-reply", { text: "and with tax?" })
      yield* call("POST", "/scenarios/slack-mention", { channel: "C0NEW", text: "hi", author: "kim" })
      yield* call("POST", "/scenarios/intercom-conversation")
      yield* call("POST", "/scenarios/intercom-reply", { text: "thanks" })
      const sent = (yield* deliveries).map((delivery) => JSON.parse(delivery.body))
      const page = (yield* call("GET", "/")).text

      expect([early.status, earlyCustomer.status]).toEqual([409, 409])
      expect(sent[1].event).toMatchObject({ type: "message", thread_ts: root.id })
      expect(sent[3].d.message_reference).toEqual({ message_id: discordRoot.id })
      expect(sent[6]).toMatchObject({
        topic: "conversation.user.replied",
        data: { item: { part: { body: "thanks" } } }
      })
      expect(page).toContain("#product")
      expect(page).toContain("C0NEW")
    }).pipe(Effect.scoped)
  )

  it.live("searches and reads the help center", () =>
    Effect.gen(function* () {
      const { call } = yield* harness
      const hits = (yield* call("GET", "/helpcenter/search?q=upgrade+proration")).json()
      const none = (yield* call("GET", "/helpcenter/search")).json()
      const article = (yield* call("GET", "/helpcenter/articles/refunds")).json()
      const missing = yield* call("GET", "/helpcenter/articles/nope")

      expect(hits[0].id).toBe("changing-plans")
      expect(none).toEqual([])
      expect(article.title).toBe("Refund policy")
      expect(missing.status).toBe(404)
    }).pipe(Effect.scoped)
  )

  it.live("lets tether open a pull request, lists open and closed ones, and refuses unknown repos", () =>
    Effect.gen(function* () {
      const { call } = yield* harness

      const opened = yield* call("POST", "/github/repos/acme/shop/pulls", {
        head: "tether/fix",
        base: "main",
        title: "Fix it",
        body: "why"
      })

      const elsewhere = yield* call("POST", "/github/repos/acme/nope/pulls", {
        head: "x",
        base: "main",
        title: "t",
        body: "b"
      })

      const merged = yield* call("POST", "/scenarios/merge-pr", { number: opened.json().number })
      const badMerge = yield* call("POST", "/scenarios/merge-pr", { number: "seven" })
      const open = (yield* call("GET", "/github/repos/acme/shop/pulls?state=open")).json()
      const closed = (yield* call("GET", "/github/repos/acme/shop/pulls?state=closed")).json()
      const all = (yield* call("GET", "/github/repos/acme/shop/pulls?state=all")).json()
      const noComments = yield* call("GET", "/github/repos/acme/shop/issues/999/comments")
      const strangeLabels = yield* call("POST", "/github/repos/acme/nope/issues/1/labels", { labels: ["bug"] })

      expect(opened.status).toBe(201)
      expect(opened.json().html_url).toContain("/github/acme/shop/pull/")
      expect(elsewhere.status).toBe(404)
      expect([merged.text, badMerge.status]).toEqual(["merged", 400])
      expect(open).toEqual([])
      expect(closed).toEqual([expect.objectContaining({ title: "Fix it", merged: true, state: "closed" })])
      expect(all).toHaveLength(1)
      expect(noComments.status).toBe(404)
      expect(strangeLabels.status).toBe(404)
    }).pipe(Effect.scoped)
  )

  it.live("shows labels and conversations on its page", () =>
    Effect.gen(function* () {
      const { call } = yield* harness
      const opened = (yield* call("POST", "/scenarios/github-pr", {})).json()
      yield* call("POST", `/github/repos/acme/shop/issues/${opened.number}/labels`, { labels: ["risky"] })
      const issue = (yield* call("POST", "/scenarios/jira-issue", {})).json()
      yield* call("PUT", `/jira/rest/api/3/issue/${issue.key}`, { fields: { labels: ["pricing"] } })
      yield* call("POST", "/scenarios/intercom-conversation", { text: "Where is my refund?", author: "Dana" })
      const page = (yield* call("GET", "/")).text

      expect(page).toContain('<span class="tag">risky</span>')
      expect(page).toContain("Dana")
    }).pipe(Effect.scoped)
  )

  it.live("says the webhook failed when tether cannot be reached", () =>
    Effect.gen(function* () {
      const { call } = yield* harnessAt("http://down.test")
      const fired = (yield* call("POST", "/scenarios/slack-mention", {})).json()

      expect(fired.tether).toBe("failed: Transport: connection refused (POST http://down.test/hooks/slack)")
    }).pipe(Effect.scoped)
  )

  it.effect("keeps its state in a file, starts fresh from a bad file, and saves every change", () =>
    Effect.gen(function* () {
      const written = yield* Ref.make<ReadonlyArray<string>>([])

      const filesystem = (saved: string) =>
        FileSystem.layerNoop({
          readFileString: () => Effect.succeed(saved),
          writeFileString: (_path, text) => Ref.update(written, (all) => [...all, text])
        })

      const kept = yield* Effect.provide(
        Effect.gen(function* () {
          const world = yield* World
          yield* world.log({ service: "world", direction: "world", summary: "hello" })
          yield* world.reset

          return yield* world.state
        }),
        World.layerFile("/state/world.json").pipe(
          Layer.provide(
            filesystem('{"repos":[],"slack":[],"discord":[],"issues":[],"conversations":[],"events":[],"counter":5}')
          )
        )
      )

      const fresh = yield* Effect.provide(
        World,
        World.layerFile("/state/world.json").pipe(Layer.provide(filesystem("not json")))
      )

      const saves = yield* Ref.get(written)

      expect(kept.counter).toBe(5)
      expect(kept.events).toEqual([])
      expect(saves).toHaveLength(2)
      expect(saves[0]).toContain("hello")
      expect((yield* fresh.state).repos).toHaveLength(1)
    })
  )

  it.live("touches only the pull, issue and conversation it is asked about", () =>
    Effect.gen(function* () {
      const twoRepos = {
        ...initial,
        repos: [
          { owner: "acme", name: "docs", cloneUrl: "https://example/docs.git", labels: [], pulls: [] },
          ...initial.repos
        ]
      }

      const saved = yield* Schema.encodeEffect(Schema.fromJsonString(State))(twoRepos)

      const { call } = yield* harnessAt(
        "http://tether.test",
        World.layerFile("/w.json").pipe(
          Layer.provide(
            FileSystem.layerNoop({ readFileString: () => Effect.succeed(saved), writeFileString: () => Effect.void })
          )
        )
      )

      const first = (yield* call("POST", "/scenarios/github-pr", { branch: "docs/usage" })).json()
      const second = (yield* call("POST", "/scenarios/github-pr", "not an object")).json()
      yield* call("POST", `/github/repos/acme/shop/issues/${first.number}/labels`, { labels: [1, 99, "custom"] })
      yield* call("POST", `/github/repos/acme/shop/issues/${first.number}/comments`, { body: "first!" })
      yield* call("POST", "/scenarios/merge-pr", { number: second.number })
      const comments = (yield* call("GET", `/github/repos/acme/shop/issues/${first.number}/comments`)).json()
      const pulls = (yield* call("GET", "/github/repos/acme/shop/pulls?state=all")).json()
      const one = (yield* call("POST", "/scenarios/jira-issue", {})).json()
      const two = (yield* call("POST", "/scenarios/jira-issue", {})).json()
      yield* call("PUT", `/jira/rest/api/3/issue/${two.key}`, { fields: { labels: ["pricing"] } })
      const opening = (yield* call("POST", "/scenarios/intercom-conversation", {})).json()
      yield* call("POST", "/scenarios/intercom-conversation", { author: "Dana", text: "hi" })
      yield* call("POST", `/intercom/conversations/${opening.id}/reply`, { body: "on it" })
      yield* call("POST", "/scenarios/intercom-reply", {})
      yield* call("POST", "/slack/api/chat.postMessage", { channel: "C0ENG", text: "deploy finished" })
      const asked = (yield* call("POST", "/scenarios/slack-mention", { channel: "C0ENG", text: "who?" })).json()
      yield* call("POST", "/slack/api/reactions.add", { channel: "C0ENG", timestamp: asked.id, name: "eyes" })
      const state = (yield* call("GET", "/state")).json()
      const page = (yield* call("GET", "/")).text

      expect(pulls.find((pull: { number: number }) => pull.number === first.number).labels).toEqual([
        { name: "bug" },
        { name: "99" },
        { name: "custom" }
      ])
      expect(pulls.find((pull: { number: number }) => pull.number === second.number).merged).toBe(true)
      expect(comments).toEqual([{ id: first.number * 1000, user: { login: "tether[bot]" }, body: "first!" }])
      expect(state.repos[0].pulls).toEqual([])
      expect(state.issues.find((issue: { key: string }) => issue.key === one.key).labels).toEqual([])
      expect(state.conversations[1].parts).toHaveLength(2)
      expect(state.slack.at(-1).author).toBe("sam")
      expect(page).toContain("deploy finished")
      expect(page).toContain(":eyes:")
    }).pipe(Effect.scoped)
  )

  it.live("ranks help center articles by how many words match", () =>
    Effect.gen(function* () {
      const { call } = yield* harness
      const hits = (yield* call("GET", "/helpcenter/search?q=plan+seats+refund+tax+coupon")).json()

      expect(hits.length).toBeGreaterThan(1)
    }).pipe(Effect.scoped)
  )

  it.live(
    "takes reviews with inline comments, closes a pull request without merging, and says null for empty text",
    () =>
      Effect.gen(function* () {
        const { call } = yield* harness

        const opened = (yield* call("POST", "/github/repos/acme/shop/pulls", {
          head: "b",
          base: "main",
          title: "T",
          body: ""
        })).json()

        const base = `/github/repos/acme/shop/pulls/${opened.number}`

        const review = (yield* call("POST", `${base}/reviews`, {
          author: "qa-reviewer",
          body: "a few things",
          event: "REQUEST_CHANGES",
          comments: [
            { path: "src/a.ts", position: 3, body: "rename" },
            { path: "src/b.ts", body: "why?" }
          ]
        })).json()

        yield* call("POST", `${base}/reviews`, {})
        const reviews = (yield* call("GET", `${base}/reviews`)).json()
        const inline = (yield* call("GET", `${base}/reviews/${review.id}/comments`)).json()
        const noInline = (yield* call("GET", `${base}/reviews/1/comments`)).json()

        const quiet = (yield* call("POST", "/github/repos/acme/shop/pulls", {
          head: "q",
          base: "main",
          title: "Q",
          body: "q"
        })).json()

        const quietReviews = (yield* call("GET", `/github/repos/acme/shop/pulls/${quiet.number}/reviews`)).json()

        const quietInline = (yield* call(
          "GET",
          `/github/repos/acme/shop/pulls/${quiet.number}/reviews/1/comments`
        )).json()

        const nowhere = (yield* call("GET", "/github/repos/acme/shop/pulls/1/reviews")).json()
        const nowhereInline = (yield* call("GET", "/github/repos/acme/shop/pulls/1/reviews/1/comments")).json()
        const closed = (yield* call("PATCH", base, { state: "closed" })).json()
        const pull = (yield* call("GET", base)).json()
        const listed = (yield* call("GET", "/github/repos/acme/shop/pulls?state=closed")).json()
        const labels = (yield* call("GET", "/github/repos/acme/shop/labels")).json()
        const issue = (yield* call("POST", "/scenarios/jira-issue", { description: "" })).json()
        const fields = (yield* call("GET", `/jira/rest/api/3/issue/${issue.key}`)).json().fields

        expect(reviews).toEqual([
          { id: review.id, user: { login: "qa-reviewer" }, body: "a few things", state: "REQUEST_CHANGES" },
          expect.objectContaining({ user: { login: "alice" }, body: null, state: "COMMENT" })
        ])
        expect(inline).toEqual([
          { id: review.id * 100, user: { login: "qa-reviewer" }, path: "src/a.ts", position: 3, body: "rename" },
          { id: review.id * 100 + 1, user: { login: "qa-reviewer" }, path: "src/b.ts", body: "why?" }
        ])
        expect([noInline, nowhere, nowhereInline, quietReviews, quietInline]).toEqual([[], [], [], [], []])
        expect(closed.state).toBe("closed")
        expect(pull).toMatchObject({ body: null, state: "closed", merged: false })
        expect(pull.head.repo).toBeUndefined()
        expect(listed).toHaveLength(1)
        expect(labels.at(-1)).toEqual({ id: 8, name: "tether", description: null })
        expect(fields.description).toBeNull()
      }).pipe(Effect.scoped)
  )
})
