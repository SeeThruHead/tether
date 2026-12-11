import { Array, Effect, Layer, Option, Predicate, Schema, String } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import {
  type CommitStatus,
  type Issue,
  type Pull,
  type Repo,
  type RepoIssue,
  type Review,
  ReviewComment,
  type State,
  World,
  nextId
} from "./World.ts"

const RepoPath = Schema.Struct({ owner: Schema.String, repo: Schema.String })
const PullsQuery = Schema.Struct({ state: Schema.optionalKey(Schema.String) })
const PullPath = Schema.Struct({ owner: Schema.String, repo: Schema.String, number: Schema.FiniteFromString })

const ReviewPath = Schema.Struct({
  owner: Schema.String,
  repo: Schema.String,
  number: Schema.FiniteFromString,
  review: Schema.FiniteFromString
})

const ReviewInput = Schema.Struct({
  author: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(Schema.String),
  comments: Schema.optionalKey(Schema.Array(ReviewComment))
})

const KeyPath = Schema.Struct({ key: Schema.String })
const BranchPath = Schema.Struct({ owner: Schema.String, repo: Schema.String, branch: Schema.String })
const ShaPath = Schema.Struct({ owner: Schema.String, repo: Schema.String, sha: Schema.String })

const StatusInput = Schema.Struct({
  state: Schema.String,
  context: Schema.String,
  description: Schema.String,
  target_url: Schema.String
})

const IssueInput = Schema.Struct({ title: Schema.String, body: Schema.String })
const ChannelPath = Schema.Struct({ channel: Schema.String })
const IdPath = Schema.Struct({ id: Schema.String })

const notFound = (what: string) => HttpServerResponse.jsonUnsafe({ message: `Not Found: ${what}` }, { status: 404 })

const badRequest = (error: { readonly message: string }) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ message: error.message }, { status: 400 }))

const route = <E extends { readonly message: string }, R>(
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: `/${string}`,
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
) => HttpRouter.add(method, path, handler.pipe(Effect.catch(badRequest)))

const findRepo = (state: State, owner: string, name: string) =>
  Array.findFirst(state.repos, (repo) => repo.owner === owner && repo.name === name)

const findPull = (repo: Repo, number: number) => Array.findFirst(repo.pulls, (pull) => pull.number === number)

const withPull = (state: State, owner: string, name: string, number: number, change: (pull: Pull) => Pull): State => ({
  ...state,
  repos: Array.map(state.repos, (repo) =>
    repo.owner === owner && repo.name === name
      ? { ...repo, pulls: Array.map(repo.pulls, (pull) => (pull.number === number ? change(pull) : pull)) }
      : repo
  )
})

const withRepo = (state: State, owner: string, name: string, change: (repo: Repo) => Repo): State => ({
  ...state,
  repos: Array.map(state.repos, (repo) => (repo.owner === owner && repo.name === name ? change(repo) : repo))
})

const withRepoIssue = (
  state: State,
  owner: string,
  name: string,
  number: number,
  change: (issue: RepoIssue) => RepoIssue
): State =>
  withRepo(state, owner, name, (repo) => ({
    ...repo,
    issues: Array.map(repo.issues ?? [], (issue) => (issue.number === number ? change(issue) : issue))
  }))

const orNull = (text: string): string | null => (text === "" ? null : text)

const isOpen = (pull: Pull): boolean => pull.merged !== true && pull.closed !== true

const pullJson = (repo: Repo, pull: Pull) => ({
  number: pull.number,
  title: pull.title,
  body: orNull(pull.body),
  state: isOpen(pull) ? "open" : "closed",
  merged: pull.merged === true,
  html_url: `http://localhost:7800/github/${repo.owner}/${repo.name}/pull/${pull.number}`,
  head: {
    ref: pull.head.ref,
    sha: pull.head.sha,
    ...(pull.fromApi === true ? {} : { repo: { clone_url: repo.cloneUrl } })
  },
  base: { ref: "main" },
  labels: Array.map(pull.labels, (name) => ({ name }))
})

const CreatePull = Schema.Struct({
  head: Schema.String,
  base: Schema.String,
  title: Schema.String,
  body: Schema.String
})

const commits = Layer.mergeAll(
  route(
    "PATCH",
    "/github/repos/:owner/:repo/issues/:number",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)

      const change = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({
          title: Schema.optionalKey(Schema.String),
          body: Schema.optionalKey(Schema.String),
          state: Schema.optionalKey(Schema.Literals(["open", "closed"]))
        })
      )

      yield* (yield* World).update((state) => [
        undefined,
        withRepoIssue(state, path.owner, path.repo, path.number, (issue) => ({ ...issue, ...change }))
      ])

      return HttpServerResponse.jsonUnsafe({ number: path.number })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/issues",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(RepoPath)
      const state = yield* (yield* World).state

      return Option.match(findRepo(state, path.owner, path.repo), {
        onNone: () => notFound(`${path.owner}/${path.repo}`),
        onSome: (repo) =>
          HttpServerResponse.jsonUnsafe(
            Array.map(
              Array.filter(repo.issues ?? [], (issue) => issue.state !== "closed"),
              (issue) => ({
                number: issue.number,
                title: issue.title,
                body: issue.body,
                user: { login: issue.author ?? "tether[bot]" },
                labels: Array.map(issue.labels ?? [], (name) => ({ name }))
              })
            )
          )
      })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/branches/:branch",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(BranchPath)
      const state = yield* (yield* World).state

      return Option.match(findRepo(state, path.owner, path.repo), {
        onNone: () => notFound(`${path.owner}/${path.repo}`),
        onSome: (repo) => {
          const head = repo.head ?? String.repeat(40)("0")

          return HttpServerResponse.jsonUnsafe({ name: path.branch, commit: { id: head, sha: head } })
        }
      })
    })
  ),
  route(
    "POST",
    "/github/repos/:owner/:repo/statuses/:sha",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(ShaPath)
      const body = yield* HttpServerRequest.schemaBodyJson(StatusInput)
      const status: CommitStatus = { sha: path.sha, ...body }
      yield* (yield* World).update((state) => [
        undefined,
        withRepo(state, path.owner, path.repo, (repo) => ({ ...repo, statuses: [...(repo.statuses ?? []), status] }))
      ])

      return HttpServerResponse.jsonUnsafe(status, { status: 201 })
    })
  ),
  route(
    "POST",
    "/github/repos/:owner/:repo/issues",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(RepoPath)
      const body = yield* HttpServerRequest.schemaBodyJson(IssueInput)

      const created = yield* (yield* World).update((state): readonly [RepoIssue, State] => {
        const [number, next] = nextId(state)
        const issue: RepoIssue = { number, ...body }

        return [
          issue,
          withRepo(next, path.owner, path.repo, (repo) => ({ ...repo, issues: [...(repo.issues ?? []), issue] }))
        ]
      })

      return HttpServerResponse.jsonUnsafe(
        {
          number: created.number,
          html_url: `http://localhost:7800/github/${path.owner}/${path.repo}/issues/${created.number}`
        },
        { status: 201 }
      )
    })
  )
)

const github = Layer.mergeAll(
  commits,
  route(
    "POST",
    "/github/repos/:owner/:repo/pulls",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(RepoPath)
      const body = yield* HttpServerRequest.schemaBodyJson(CreatePull)
      const world = yield* World

      const created = yield* world.update((state): readonly [Option.Option<Pull>, State] => {
        const [number, next] = nextId(state)

        const pull: Pull = {
          number,
          title: body.title,
          body: body.body,
          head: { ref: body.head, sha: String.padEnd(40, "b")(`${number}`) },
          files: [],
          labels: [],
          comments: [],
          fromApi: true
        }

        const exists = Option.isSome(findRepo(next, path.owner, path.repo))

        return [
          exists ? Option.some(pull) : Option.none(),
          {
            ...next,
            repos: Array.map(next.repos, (repo) =>
              repo.owner === path.owner && repo.name === path.repo ? { ...repo, pulls: [...repo.pulls, pull] } : repo
            )
          }
        ]
      })

      return yield* Option.match(created, {
        onNone: () => Effect.succeed(notFound(`${path.owner}/${path.repo}`)),
        onSome: (pull) =>
          Effect.as(
            world.log({
              service: "github",
              direction: "from tether",
              summary: `opened ${path.owner}/${path.repo}#${pull.number}: ${pull.title}`
            }),
            HttpServerResponse.jsonUnsafe(
              {
                number: pull.number,
                html_url: `http://localhost:7800/github/${path.owner}/${path.repo}/pull/${pull.number}`
              },
              { status: 201 }
            )
          )
      })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/issues/:number/comments",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)
      const state = yield* (yield* World).state
      const found = Option.flatMap(findRepo(state, path.owner, path.repo), (repo) => findPull(repo, path.number))

      return Option.match(found, {
        onNone: () => notFound(`pull ${path.number}`),
        onSome: (pull) =>
          HttpServerResponse.jsonUnsafe(
            Array.map(pull.comments, (comment, index) => ({
              id: pull.number * 1000 + index,
              user: { login: comment.author },
              body: comment.body
            }))
          )
      })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/pulls/:number/reviews",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)
      const world = yield* World
      const state = yield* world.state
      const found = Option.flatMap(findRepo(state, path.owner, path.repo), (repo) => findPull(repo, path.number))

      return HttpServerResponse.jsonUnsafe(
        Array.map(Option.match(found, { onNone: () => [], onSome: (pull) => pull.reviews ?? [] }), (review) => ({
          id: review.id,
          user: { login: review.author },
          body: orNull(review.body),
          state: review.state
        }))
      )
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/pulls/:number/reviews/:review/comments",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(ReviewPath)
      const world = yield* World
      const state = yield* world.state
      const found = Option.flatMap(findRepo(state, path.owner, path.repo), (repo) => findPull(repo, path.number))

      const review = Option.flatMap(found, (pull) =>
        Array.findFirst(pull.reviews ?? [], (item) => item.id === path.review)
      )

      return HttpServerResponse.jsonUnsafe(
        Option.match(review, {
          onNone: () => [],
          onSome: (item) =>
            Array.map(item.comments, (comment, index) => ({
              id: path.review * 100 + index,
              user: { login: item.author },
              ...comment
            }))
        })
      )
    })
  ),
  route(
    "POST",
    "/github/repos/:owner/:repo/pulls/:number/reviews",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)
      const body = yield* HttpServerRequest.schemaBodyJson(ReviewInput)
      const world = yield* World

      const id = yield* world.update((state): readonly [number, State] => {
        const [next, updated] = nextId(state)

        const review: Review = {
          id: next,
          author: body.author ?? "alice",
          body: body.body ?? "",
          state: body.event ?? "COMMENT",
          comments: body.comments ?? []
        }

        return [
          next,
          withPull(updated, path.owner, path.repo, path.number, (pull) => ({
            ...pull,
            reviews: [...(pull.reviews ?? []), review]
          }))
        ]
      })

      yield* world.log({ service: "github", direction: "world", summary: `review on #${path.number}` })

      return HttpServerResponse.jsonUnsafe({ id }, { status: 201 })
    })
  ),
  route(
    "PATCH",
    "/github/repos/:owner/:repo/pulls/:number",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)

      const body = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ state: Schema.Literals(["open", "closed"]) })
      )

      const world = yield* World
      yield* world.update((state) => [
        undefined,
        withPull(state, path.owner, path.repo, path.number, (pull) => ({ ...pull, closed: body.state === "closed" }))
      ])
      yield* world.log({ service: "github", direction: "world", summary: `#${path.number} is ${body.state}` })

      return HttpServerResponse.jsonUnsafe({ number: path.number, state: body.state })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/pulls",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(RepoPath)
      const wanted = (yield* HttpServerRequest.schemaSearchParams(PullsQuery)).state ?? "open"
      const state = yield* (yield* World).state

      return Option.match(findRepo(state, path.owner, path.repo), {
        onNone: () => notFound(`${path.owner}/${path.repo}`),
        onSome: (repo) =>
          HttpServerResponse.jsonUnsafe(
            Array.map(
              Array.filter(repo.pulls, (pull) => wanted === "all" || (isOpen(pull) ? "open" : "closed") === wanted),
              (pull) => pullJson(repo, pull)
            )
          )
      })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/pulls/:number",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)
      const state = yield* (yield* World).state

      const found = Option.flatMap(findRepo(state, path.owner, path.repo), (repo) =>
        Option.map(findPull(repo, path.number), (pull) => pullJson(repo, pull))
      )

      return Option.match(found, {
        onNone: () => notFound(`pull ${path.number}`),
        onSome: HttpServerResponse.jsonUnsafe
      })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/pulls/:number/files",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)
      const state = yield* (yield* World).state
      const found = Option.flatMap(findRepo(state, path.owner, path.repo), (repo) => findPull(repo, path.number))

      return Option.match(found, {
        onNone: () => notFound(`pull ${path.number}`),
        onSome: (pull) => HttpServerResponse.jsonUnsafe(pull.files)
      })
    })
  ),
  route(
    "GET",
    "/github/repos/:owner/:repo/labels",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(RepoPath)
      const state = yield* (yield* World).state

      return Option.match(findRepo(state, path.owner, path.repo), {
        onNone: () => notFound(`${path.owner}/${path.repo}`),
        onSome: (repo) =>
          HttpServerResponse.jsonUnsafe(
            Array.map(repo.labels, (label, index) => ({
              id: index + 1,
              name: label.name,
              description: orNull(label.description)
            }))
          )
      })
    })
  ),
  route(
    "POST",
    "/github/repos/:owner/:repo/issues/:number/labels",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)

      const given = yield* HttpServerRequest.schemaBodyJson(
        Schema.Struct({ labels: Schema.Array(Schema.Union([Schema.String, Schema.Finite])) })
      )

      const world = yield* World
      const current = yield* world.state
      const found = findRepo(current, path.owner, path.repo)

      if (Option.isNone(found)) return notFound(`${path.owner}/${path.repo}`)
      const known = found.value.labels

      const body = {
        labels: Array.map(given.labels, (label) =>
          Predicate.isNumber(label) ? (known[label - 1]?.name ?? `${label}`) : label
        )
      }

      yield* world.update((state) => [
        undefined,
        withRepoIssue(
          withPull(state, path.owner, path.repo, path.number, (pull) => ({
            ...pull,
            labels: Array.dedupe([...pull.labels, ...body.labels])
          })),
          path.owner,
          path.repo,
          path.number,
          (issue) => ({ ...issue, labels: Array.dedupe([...(issue.labels ?? []), ...body.labels]) })
        )
      ])
      yield* world.log({
        service: "github",
        direction: "from tether",
        summary: `labelled ${path.owner}/${path.repo}#${path.number}: ${Array.join(body.labels, ", ")}`
      })

      return HttpServerResponse.jsonUnsafe(Array.map(body.labels, (name) => ({ name })))
    })
  ),
  route(
    "POST",
    "/github/repos/:owner/:repo/issues/:number/comments",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(PullPath)
      const body = yield* HttpServerRequest.schemaBodyJson(Schema.Struct({ body: Schema.String }))
      const world = yield* World
      yield* world.update((state, now) => [
        undefined,
        withRepoIssue(
          withPull(state, path.owner, path.repo, path.number, (pull) => ({
            ...pull,
            comments: [...pull.comments, { author: "tether[bot]", body: body.body, at: now }]
          })),
          path.owner,
          path.repo,
          path.number,
          (issue) => ({ ...issue, comments: [...(issue.comments ?? []), body.body] })
        )
      ])
      yield* world.log({
        service: "github",
        direction: "from tether",
        summary: `commented on ${path.owner}/${path.repo}#${path.number}`
      })

      return HttpServerResponse.jsonUnsafe({ id: 1, body: body.body }, { status: 201 })
    })
  )
)

const SlackPost = Schema.Struct({
  channel: Schema.String,
  thread_ts: Schema.optionalKey(Schema.String),
  text: Schema.String
})

const SlackReaction = Schema.Struct({ channel: Schema.String, timestamp: Schema.String, name: Schema.String })

const slack = Layer.mergeAll(
  route(
    "POST",
    "/slack/api/chat.postMessage",
    Effect.gen(function* () {
      const body = yield* HttpServerRequest.schemaBodyJson(SlackPost)
      const world = yield* World

      const ts = yield* world.update((state, now) => {
        const [id, next] = nextId(state)

        const message = {
          id: `${id}.000`,
          channel: body.channel,
          thread: body.thread_ts,
          author: "tether",
          text: body.text,
          reactions: [],
          at: now
        }

        return [message.id, { ...next, slack: [...next.slack, message] }]
      })

      yield* world.log({ service: "slack", direction: "from tether", summary: `replied in #${body.channel}` })

      return HttpServerResponse.jsonUnsafe({ ok: true, ts, channel: body.channel })
    })
  ),
  route(
    "POST",
    "/slack/api/reactions.add",
    Effect.gen(function* () {
      const body = yield* HttpServerRequest.schemaBodyJson(SlackReaction)
      const world = yield* World
      yield* world.update((state) => [
        undefined,
        {
          ...state,
          slack: Array.map(state.slack, (message) =>
            message.id === body.timestamp ? { ...message, reactions: [...message.reactions, body.name] } : message
          )
        }
      ])
      yield* world.log({ service: "slack", direction: "from tether", summary: `reacted :${body.name}:` })

      return HttpServerResponse.jsonUnsafe({ ok: true })
    })
  )
)

const DiscordPost = Schema.Struct({
  content: Schema.String,
  message_reference: Schema.optionalKey(Schema.Struct({ message_id: Schema.String }))
})

const discord = Layer.mergeAll(
  route(
    "POST",
    "/discord/api/v10/channels/:channel/messages",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(ChannelPath)
      const body = yield* HttpServerRequest.schemaBodyJson(DiscordPost)
      const world = yield* World

      const id = yield* world.update((state, now) => {
        const [next, counted] = nextId(state)

        const message = {
          id: `${next}`,
          channel: path.channel,
          thread: body.message_reference?.message_id,
          author: "tether",
          text: body.content,
          reactions: [],
          at: now
        }

        return [message.id, { ...counted, discord: [...counted.discord, message] }]
      })

      yield* world.log({ service: "discord", direction: "from tether", summary: `replied in channel ${path.channel}` })

      return HttpServerResponse.jsonUnsafe({ id, channel_id: path.channel, content: body.content })
    })
  ),
  route(
    "POST",
    "/discord/api/v10/channels/:channel/typing",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(ChannelPath)
      yield* (yield* World).log({ service: "discord", direction: "from tether", summary: `typing in ${path.channel}` })

      return HttpServerResponse.empty({ status: 204 })
    })
  )
)

const issueJson = (issue: Issue) => ({
  key: issue.key,
  fields: {
    summary: issue.summary,
    description: orNull(issue.description),
    reporter: { displayName: issue.reporter },
    status: { name: issue.status },
    priority: { name: issue.priority },
    labels: issue.labels,
    comment: {
      comments: Array.map(issue.comments, (comment) => ({
        author: { displayName: comment.author },
        body: comment.body
      }))
    }
  }
})

const withIssue = (state: State, key: string, change: (issue: Issue) => Issue): State => ({
  ...state,
  issues: Array.map(state.issues, (issue) => (issue.key === key ? change(issue) : issue))
})

const JiraUpdate = Schema.Struct({
  fields: Schema.Struct({
    labels: Schema.optionalKey(Schema.Array(Schema.String)),
    priority: Schema.optionalKey(Schema.Struct({ name: Schema.String }))
  })
})

const jira = Layer.mergeAll(
  route(
    "GET",
    "/jira/rest/api/3/issue/:key",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(KeyPath)
      const state = yield* (yield* World).state

      return Option.match(
        Array.findFirst(state.issues, (issue) => issue.key === path.key),
        { onNone: () => notFound(path.key), onSome: (issue) => HttpServerResponse.jsonUnsafe(issueJson(issue)) }
      )
    })
  ),
  route(
    "PUT",
    "/jira/rest/api/3/issue/:key",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(KeyPath)
      const body = yield* HttpServerRequest.schemaBodyJson(JiraUpdate)
      const world = yield* World
      yield* world.update((state) => [
        undefined,
        withIssue(state, path.key, (issue) => ({
          ...issue,
          labels: body.fields.labels ?? issue.labels,
          priority: body.fields.priority?.name ?? issue.priority,
          status: "Triaged"
        }))
      ])
      yield* world.log({
        service: "jira",
        direction: "from tether",
        summary: `updated ${path.key}: priority ${body.fields.priority?.name ?? "unchanged"}, labels ${Array.join(body.fields.labels ?? [], ", ")}`
      })

      return HttpServerResponse.empty({ status: 204 })
    })
  ),
  route(
    "POST",
    "/jira/rest/api/3/issue/:key/comment",
    Effect.gen(function* () {
      const path = yield* HttpRouter.schemaPathParams(KeyPath)
      const body = yield* HttpServerRequest.schemaBodyJson(Schema.Struct({ body: Schema.String }))
      const world = yield* World
      yield* world.update((state, now) => [
        undefined,
        withIssue(state, path.key, (issue) => ({
          ...issue,
          comments: [...issue.comments, { author: "tether", body: body.body, at: now }]
        }))
      ])
      yield* world.log({ service: "jira", direction: "from tether", summary: `commented on ${path.key}` })

      return HttpServerResponse.jsonUnsafe({ id: "1" }, { status: 201 })
    })
  )
)

const intercom = route(
  "POST",
  "/intercom/conversations/:id/reply",
  Effect.gen(function* () {
    const path = yield* HttpRouter.schemaPathParams(IdPath)
    const body = yield* HttpServerRequest.schemaBodyJson(Schema.Struct({ body: Schema.String }))
    const world = yield* World
    yield* world.update((state, now) => [
      undefined,
      {
        ...state,
        conversations: Array.map(state.conversations, (conversation) =>
          conversation.id === path.id
            ? {
                ...conversation,
                parts: [...conversation.parts, { author: "tether", body: body.body, at: now }],
                state: "replied"
              }
            : conversation
        )
      }
    ])
    yield* world.log({
      service: "intercom",
      direction: "from tether",
      summary: `replied to conversation ${path.id}: ${String.substring(0, 60)(body.body)}`
    })

    return HttpServerResponse.jsonUnsafe({ type: "conversation", id: path.id })
  })
)

export const Apis = Layer.mergeAll(github, slack, discord, jira, intercom)
