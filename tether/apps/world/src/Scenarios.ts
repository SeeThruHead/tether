import { Effect, Layer, Schema, String } from "effect"
import { Hex } from "effect/encoding"
import { HttpClient, HttpClientRequest, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { type Conversation, type Pull, type State, World, nextId } from "./World.ts"

const playground = "https://gitea.sthloc.vip/sth/tether-playground"

type Template = Omit<Pull, "number" | "head" | "labels" | "comments"> & { readonly ref: string }

const moneyInCents: Template = {
  ref: "fix/money-in-cents",
  title: "Keep money in integer cents",
  body: "0.1 + 0.2 came out as 0.30000000000000004. Prices are now integer cents, and discounts round to a whole cent. Renames total/discount to totalCents/discountCents.",
  files: [
    { filename: "src/cart.ts", status: "modified", additions: 5, deletions: 4 },
    { filename: "test/cart.test.ts", status: "modified", additions: 6, deletions: 6 }
  ]
}

const branches: Record<string, Template> = {
  "fix/money-in-cents": moneyInCents,
  "docs/usage": {
    ref: "docs/usage",
    title: "Usage example and an empty-cart test",
    body: "README gets a usage snippet; tests cover an empty cart.",
    files: [
      { filename: "README.md", status: "modified", additions: 8, deletions: 0 },
      { filename: "test/cart.test.ts", status: "modified", additions: 4, deletions: 0 }
    ]
  },
  "ci/run-tests": {
    ref: "ci/run-tests",
    title: "Run tests in CI",
    body: "Adds a workflow that runs bun test on pushes and pull requests.",
    files: [{ filename: ".gitea/workflows/test.yaml", status: "added", additions: 8, deletions: 0 }]
  }
}

const encoder = new TextEncoder()

const hmac = Effect.fnUntraced(function* (secret: string, body: string) {
  const key = yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  )

  const signature = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(body)))

  return Hex.encode(new Uint8Array(signature))
})

const Json = Schema.fromJsonString(Schema.Json)

export type Target = { readonly tether: string; readonly secret: string }

const deliver = Effect.fnUntraced(function* (
  target: Target,
  service: "github" | "slack" | "discord" | "jira" | "intercom",
  payload: Schema.Json,
  headers: Record<string, string>
) {
  const world = yield* World
  const client = yield* HttpClient.HttpClient
  const body = yield* Schema.encodeEffect(Json)(payload).pipe(Effect.orDie)
  const signature = yield* hmac(target.secret, body)

  const response = yield* HttpClientRequest.post(`${target.tether}/hooks/${service}`).pipe(
    HttpClientRequest.setHeaders({
      ...headers,
      "x-hub-signature-256": `sha256=${signature}`,
      authorization: `Bearer ${target.secret}`
    }),
    HttpClientRequest.bodyText(body, "application/json"),
    client.execute,
    Effect.flatMap((answer) => Effect.map(answer.text, (text) => `${answer.status} ${text}`)),
    Effect.catch((error) => Effect.succeed(`failed: ${error.message}`))
  )

  yield* world.log({ service, direction: "to tether", summary: `webhook delivered, tether answered ${response}` })

  return response
})

const Branch = Schema.Struct({ branch: Schema.optionalKey(Schema.String) })
const Text = Schema.Struct({ text: Schema.optionalKey(Schema.String), author: Schema.optionalKey(Schema.String) })

const IssueInput = Schema.Struct({
  summary: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String)
})

const noBranch: typeof Branch.Type = {}
const noText: typeof Text.Type = {}
const noIssue: typeof IssueInput.Type = {}

const openPull = Effect.fnUntraced(function* (target: Target) {
  const input = yield* HttpServerRequest.schemaBodyJson(Branch).pipe(Effect.orElseSucceed(() => noBranch))
  const template = branches[input.branch ?? moneyInCents.ref] ?? moneyInCents
  const world = yield* World

  const pull = yield* world.update((state): readonly [Pull, State] => {
    const [number, next] = nextId(state)

    const created: Pull = {
      number,
      title: template.title,
      body: template.body,
      files: template.files,
      head: { ref: template.ref, sha: String.padEnd(40, "a")(`${number}${template.ref.length}`) },
      labels: [],
      comments: []
    }

    return [
      created,
      {
        ...next,
        repos: next.repos.map((repo) => (repo.name === "shop" ? { ...repo, pulls: [...repo.pulls, created] } : repo))
      }
    ]
  })

  yield* world.log({
    service: "github",
    direction: "world",
    summary: `alice opened acme/shop#${pull.number}: ${pull.title}`
  })

  const answer = yield* deliver(
    target,
    "github",
    {
      action: "opened",
      number: pull.number,
      pull_request: { number: pull.number, title: pull.title, head: pull.head },
      repository: { name: "shop", owner: { login: "acme" }, clone_url: `${playground}.git` },
      sender: { login: "alice" }
    },
    { "x-github-event": "pull_request", "x-github-delivery": `delivery-${pull.number}` }
  )

  return HttpServerResponse.jsonUnsafe({ number: pull.number, tether: answer })
})

const billing = "https://gitea.sthloc.vip/sth/acme-billing"

const channelDefaults: Record<string, { readonly author: string; readonly text: string }> = {
  C0ENG: {
    author: "sam",
    text: "make a PR: proration assumes every billing period is 30 days. Use the real number of days in the customer's billing period, and add tests for February and a 31-day month."
  },
  C0SUP: {
    author: "dana",
    text: "PSA for a customer on Team with 12 seats: their invoice says $313.20 a month, but they read the help center and say the first 10 seats are full price so it should be $342.20. Which is right, why, and what should I tell them?"
  },
  C0PROD: {
    author: "priya.pm",
    text: "How exactly do we calculate what a customer pays when they upgrade from Starter to Team in the middle of the month? Walk me through a real example and tell me anything surprising."
  },
  "4242": {
    author: "sam",
    text: `which coupon wins if a customer enters two of them, and what happens with tax? ${billing}`
  }
}

const ChatInput = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(Schema.String),
  channel: Schema.optionalKey(Schema.String)
})

const noChat: typeof ChatInput.Type = {}

const chatMessage = Effect.fnUntraced(function* (target: Target, service: "slack" | "discord", reply: boolean) {
  const input = yield* HttpServerRequest.schemaBodyJson(ChatInput).pipe(Effect.orElseSucceed(() => noChat))
  const channel = input.channel ?? (service === "slack" ? "C0ENG" : "4242")
  const defaults = channelDefaults[channel] ?? { author: "sam", text: "hello" }
  const world = yield* World
  const before = yield* world.state
  const messages = service === "slack" ? before.slack : before.discord

  const root = messages
    .filter((message) => message.channel === channel && message.thread === undefined && message.author !== "tether")
    .at(-1)

  if (reply && root === undefined) return HttpServerResponse.text("no conversation to reply to yet", { status: 409 })

  const text =
    input.text ?? (reply ? "Thanks. Can you also show what happens if they add one more seat?" : defaults.text)

  const author = input.author ?? (reply && root !== undefined ? root.author : defaults.author)
  const thread = reply ? root?.id : undefined

  const message = yield* world.update((state, now) => {
    const [id, next] = nextId(state)

    const created = {
      id: service === "slack" ? `${id}.000` : `${id}`,
      channel,
      thread,
      author,
      text,
      reactions: [],
      at: now
    }

    return [
      created,
      service === "slack"
        ? { ...next, slack: [...next.slack, created] }
        : { ...next, discord: [...next.discord, created] }
    ]
  })

  yield* world.log({
    service,
    direction: "world",
    summary: `${author} in ${channel}${reply ? " (thread)" : ""}: ${text}`
  })

  const payload =
    service === "slack"
      ? {
          type: "event_callback",
          event_id: `Ev${message.id}`,
          event: reply
            ? {
                type: "message",
                text,
                channel,
                ts: message.id,
                ...(thread === undefined ? {} : { thread_ts: thread }),
                user: author
              }
            : { type: "app_mention", text: `<@U0TETHER> ${text}`, channel, ts: message.id, user: author }
        }
      : {
          t: "MESSAGE_CREATE",
          d: {
            id: message.id,
            channel_id: channel,
            guild_id: "1",
            content: reply ? text : `<@777> ${text}`,
            author: { id: "9", username: author },
            mentions: reply ? [] : [{ id: "777" }],
            ...(reply && thread !== undefined ? { message_reference: { message_id: thread } } : {})
          }
        }

  const answer = yield* deliver(target, service, payload, {})

  return HttpServerResponse.jsonUnsafe({ id: message.id, tether: answer })
})

const customerReply = Effect.fnUntraced(function* (target: Target) {
  const input = yield* HttpServerRequest.schemaBodyJson(Text).pipe(Effect.orElseSucceed(() => noText))
  const world = yield* World
  const conversation = (yield* world.state).conversations.at(-1)

  if (conversation === undefined) return HttpServerResponse.text("no conversation yet", { status: 409 })
  const body = input.text ?? "Thanks! And if I had downgraded instead, would I get money back right away?"

  const partId = yield* world.update((state, now) => {
    const [id, next] = nextId(state)

    return [
      `${id}`,
      {
        ...next,
        conversations: next.conversations.map((item) =>
          item.id === conversation.id
            ? { ...item, parts: [...item.parts, { author: item.customer, body, at: now }], state: "open" }
            : item
        )
      }
    ]
  })

  yield* world.log({ service: "intercom", direction: "world", summary: `${conversation.customer}: ${body}` })

  const answer = yield* deliver(
    target,
    "intercom",
    {
      topic: "conversation.user.replied",
      data: {
        item: {
          id: conversation.id,
          source: { body: conversation.parts[0].body, author: { name: conversation.customer } },
          part: { id: partId, body }
        }
      }
    },
    {}
  )

  return HttpServerResponse.jsonUnsafe({ id: conversation.id, tether: answer })
})

const fileIssue = Effect.fnUntraced(function* (target: Target) {
  const input = yield* HttpServerRequest.schemaBodyJson(IssueInput).pipe(Effect.orElseSucceed(() => noIssue))
  const world = yield* World

  const issue = yield* world.update((state) => {
    const [id, next] = nextId(state)

    const created = {
      key: `SHOP-${id}`,
      summary: input.summary ?? "Mid-month upgrade in February charged the wrong amount",
      description:
        input.description ??
        "A customer upgraded from Starter to Team on February 15 with 5 seats. February has 28 days, so they had 14 days left and expected to pay half the difference ($42.50), but we charged $39.67. Repo: https://gitea.sthloc.vip/sth/acme-billing",
      reporter: "dana (support)",
      status: "Open",
      priority: "Medium",
      labels: [],
      comments: []
    }

    return [created, { ...next, issues: [...next.issues, created] }]
  })

  yield* world.log({ service: "jira", direction: "world", summary: `dana filed ${issue.key}: ${issue.summary}` })

  const answer = yield* deliver(
    target,
    "jira",
    {
      webhookEvent: "jira:issue_created",
      issue: { key: issue.key, fields: { summary: issue.summary, description: issue.description } }
    },
    {}
  )

  return HttpServerResponse.jsonUnsafe({ key: issue.key, tether: answer })
})

const startConversation = Effect.fnUntraced(function* (target: Target) {
  const input = yield* HttpServerRequest.schemaBodyJson(Text).pipe(Effect.orElseSucceed(() => noText))
  const world = yield* World

  const conversation = yield* world.update((state, now) => {
    const [id, next] = nextId(state)

    const created: Conversation = {
      id: `${id}`,
      customer: input.author ?? "Priya",
      parts: [
        {
          author: input.author ?? "Priya",
          body:
            input.text ??
            "Hi! I upgraded from Starter to Team on April 16 (5 seats) and got charged $42.50 right away. How did you get that number? I thought I'd pay the full Team price.",
          at: now
        }
      ],
      state: "open"
    }

    return [created, { ...next, conversations: [...next.conversations, created] }]
  })

  const first = conversation.parts[0].body
  yield* world.log({ service: "intercom", direction: "world", summary: `${conversation.customer}: ${first}` })

  const answer = yield* deliver(
    target,
    "intercom",
    {
      topic: "conversation.user.created",
      data: { item: { id: conversation.id, source: { body: first, author: { name: conversation.customer } } } }
    },
    {}
  )

  return HttpServerResponse.jsonUnsafe({ id: conversation.id, tether: answer })
})

export const Scenarios = (target: Target) =>
  Layer.mergeAll(
    HttpRouter.add("POST", "/scenarios/github-pr", openPull(target)),
    HttpRouter.add(
      "POST",
      "/scenarios/merge-pr",
      Effect.gen(function* () {
        const input = yield* HttpServerRequest.schemaBodyJson(Schema.Struct({ number: Schema.Finite }))
        const world = yield* World
        yield* world.update((state) => [
          undefined,
          {
            ...state,
            repos: state.repos.map((repo) => ({
              ...repo,
              pulls: repo.pulls.map((pull) => (pull.number === input.number ? { ...pull, merged: true } : pull))
            }))
          }
        ])
        yield* world.log({ service: "github", direction: "world", summary: `alice merged #${input.number}` })

        return HttpServerResponse.text("merged")
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("bad request", { status: 400 })))
    ),
    HttpRouter.add(
      "POST",
      "/scenarios/github-issue",
      Effect.gen(function* () {
        const input = yield* HttpServerRequest.schemaBodyJson(
          Schema.Struct({
            owner: Schema.String,
            repo: Schema.String,
            title: Schema.String,
            body: Schema.String,
            author: Schema.String,
            labels: Schema.Array(Schema.String)
          })
        )

        const world = yield* World

        const number = yield* world.update((state) => {
          const [next, counted] = nextId(state)

          return [
            next,
            {
              ...counted,
              repos: counted.repos.map((repo) =>
                repo.owner === input.owner && repo.name === input.repo
                  ? {
                      ...repo,
                      issues: [
                        ...(repo.issues ?? []),
                        {
                          number: next,
                          title: input.title,
                          body: input.body,
                          author: input.author,
                          labels: input.labels
                        }
                      ]
                    }
                  : repo
              )
            }
          ]
        })

        yield* world.log({ service: "github", direction: "world", summary: `${input.author} opened issue #${number}` })

        return HttpServerResponse.jsonUnsafe({ number })
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("bad request", { status: 400 })))
    ),
    HttpRouter.add(
      "POST",
      "/scenarios/push",
      Effect.gen(function* () {
        const input = yield* HttpServerRequest.schemaBodyJson(
          Schema.Struct({ owner: Schema.String, repo: Schema.String, sha: Schema.String })
        )

        const world = yield* World
        yield* world.update((state) => [
          undefined,
          {
            ...state,
            repos: state.repos.map((repo) =>
              repo.owner === input.owner && repo.name === input.repo ? { ...repo, head: input.sha } : repo
            )
          }
        ])
        yield* world.log({ service: "github", direction: "world", summary: `alice pushed ${input.sha} to main` })

        return HttpServerResponse.text("pushed")
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("bad request", { status: 400 })))
    ),
    HttpRouter.add("POST", "/scenarios/slack-mention", chatMessage(target, "slack", false)),
    HttpRouter.add("POST", "/scenarios/slack-reply", chatMessage(target, "slack", true)),
    HttpRouter.add("POST", "/scenarios/discord-mention", chatMessage(target, "discord", false)),
    HttpRouter.add("POST", "/scenarios/discord-reply", chatMessage(target, "discord", true)),
    HttpRouter.add("POST", "/scenarios/intercom-reply", customerReply(target)),
    HttpRouter.add("POST", "/scenarios/jira-issue", fileIssue(target)),
    HttpRouter.add("POST", "/scenarios/intercom-conversation", startConversation(target)),
    HttpRouter.add(
      "POST",
      "/scenarios/reset",
      Effect.gen(function* () {
        yield* (yield* World).reset

        return HttpServerResponse.text("reset")
      })
    )
  )
