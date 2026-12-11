import { Context, Effect, Layer, Predicate, Redacted, Schema, String } from "effect"
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"

export const GitHubLogin = Schema.NonEmptyString.pipe(Schema.brand("GitHubLogin"))

export type GitHubLogin = typeof GitHubLogin.Type

export const IssueNumber = Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)), Schema.brand("IssueNumber"))

export type IssueNumber = typeof IssueNumber.Type

export class ForgeError extends Schema.TaggedError<ForgeError, { readonly brand: unique symbol }>()("ForgeError", {
  forge: Schema.String,
  action: Schema.String,
  detail: Schema.String,
  status: Schema.NullOr(Schema.Finite),
  retryable: Schema.Boolean
}) {
  override get message() {
    return `${this.forge} could not ${this.action}: ${this.detail}`
  }
}

export const ForgeKind = Schema.Literals(["gitea", "github"])

const reasonOf = (cause: object) => (HttpClientError.isHttpClientError(cause) ? cause.reason : undefined)

const statusOf = (cause: object): number | null => {
  const reason = reasonOf(cause)

  return Predicate.isTagged(reason, "StatusCodeError") ? reason.response.status : null
}

export const retryableCause = (cause: object): boolean => {
  const status = statusOf(cause)

  if (status !== null) return status >= 500 || status === 429

  return Predicate.isTagged(reasonOf(cause), "TransportError")
}

export type ForgeKind = typeof ForgeKind.Type

const Pull = Schema.Struct({
  title: Schema.String,
  body: Schema.NullOr(Schema.String),
  html_url: Schema.String,
  head: Schema.Struct({
    sha: Schema.String,
    ref: Schema.String,
    repo: Schema.optionalKey(Schema.Struct({ clone_url: Schema.String }))
  }),
  base: Schema.Struct({ ref: Schema.String })
})

const File = Schema.Struct({
  filename: Schema.String,
  status: Schema.String,
  additions: Schema.Finite,
  deletions: Schema.Finite
})

const OpenPull = Schema.Struct({
  number: Schema.Finite,
  head: Schema.Struct({ sha: Schema.String }),
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  state: Schema.optionalKey(Schema.String),
  merged: Schema.optionalKey(Schema.NullOr(Schema.Boolean))
})

const Created = Schema.Struct({ number: Schema.Finite, html_url: Schema.String })

const IssueRow = Schema.Struct({
  number: Schema.Finite,
  title: Schema.String,
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
  user: Schema.Struct({ login: Schema.String }),
  labels: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
  pull_request: Schema.optionalKey(Schema.Unknown)
})

export type Issue = {
  readonly number: number
  readonly title: string
  readonly body: string
  readonly author: string
  readonly labels: ReadonlyArray<string>
}

const issueOf = (row: typeof IssueRow.Type): Issue => ({
  number: row.number,
  title: row.title,
  body: row.body ?? "",
  author: row.user.login,
  labels: (row.labels ?? []).map((label) => label.name)
})

const Branch = Schema.Struct({
  commit: Schema.Struct({ id: Schema.optionalKey(Schema.String), sha: Schema.optionalKey(Schema.String) })
})

export const StatusState = Schema.Literals(["pending", "success", "failure", "error"])

export type CommitStatus = {
  readonly state: typeof StatusState.Type
  readonly context: string
  readonly description: string
  readonly targetUrl: string
}

const User = Schema.Struct({ login: Schema.String })

const IssueComment = Schema.Struct({ id: Schema.Finite, user: User, body: Schema.String })

const Review = Schema.Struct({
  id: Schema.Finite,
  user: User,
  body: Schema.NullOr(Schema.String),
  state: Schema.String
})

const ReviewComment = Schema.Struct({
  id: Schema.Finite,
  user: User,
  body: Schema.String,
  path: Schema.String,
  position: Schema.optionalKey(Schema.NullOr(Schema.Finite))
})

export type Feedback = { readonly source: string; readonly author: string; readonly text: string }

const Label = Schema.Struct({ id: Schema.Finite, name: Schema.String, description: Schema.NullOr(Schema.String) })

export type Repo = { readonly owner: string; readonly repo: string }

type Client = {
  readonly kind: ForgeKind
  readonly cloneBase: string
  pull(repo: Repo, number: number): Effect.Effect<typeof Pull.Type, ForgeError>
  files(repo: Repo, number: number): Effect.Effect<ReadonlyArray<typeof File.Type>, ForgeError>
  labels(repo: Repo): Effect.Effect<ReadonlyArray<typeof Label.Type>, ForgeError>
  addLabels(repo: Repo, number: number, labels: ReadonlyArray<typeof Label.Type>): Effect.Effect<void, ForgeError>
  comment(repo: Repo, number: number, body: string): Effect.Effect<void, ForgeError>
  closePull(repo: Repo, number: number): Effect.Effect<void, ForgeError>
  branchHead(repo: Repo, branch: string): Effect.Effect<string, ForgeError>
  openIssues(repo: Repo): Effect.Effect<ReadonlyArray<Issue>, ForgeError>
  updateIssue(
    repo: Repo,
    number: number,
    change: { readonly title?: string; readonly body?: string; readonly state?: "open" | "closed" }
  ): Effect.Effect<void, ForgeError>
  setStatus(repo: Repo, sha: string, status: CommitStatus): Effect.Effect<void, ForgeError>
  createIssue(
    repo: Repo,
    issue: { readonly title: string; readonly body: string }
  ): Effect.Effect<typeof Created.Type, ForgeError>
  openPulls(repo: Repo): Effect.Effect<ReadonlyArray<typeof OpenPull.Type>, ForgeError>
  closedPulls(repo: Repo): Effect.Effect<ReadonlyArray<typeof OpenPull.Type>, ForgeError>
  createPull(
    repo: Repo,
    pull: { readonly head: string; readonly base: string; readonly title: string; readonly body: string }
  ): Effect.Effect<typeof Created.Type, ForgeError>
  feedback(repo: Repo, number: number): Effect.Effect<ReadonlyArray<Feedback>, ForgeError>
}

export type ForgeConfig = {
  readonly api: string
  readonly cloneBase: string
  readonly token: Effect.Effect<Redacted.Redacted, { readonly message: string }>
}

const base = (repo: Repo) => `/repos/${repo.owner}/${repo.repo}`

const makeClient = (kind: ForgeKind, config: ForgeConfig, http: HttpClient.HttpClient): Client => {
  const client = http.pipe(
    HttpClient.mapRequest(HttpClientRequest.prependUrl(config.api)),
    HttpClient.mapRequestEffect((request) =>
      Effect.map(config.token, (token) =>
        HttpClientRequest.setHeader(request, "Authorization", `token ${Redacted.value(token)}`)
      )
    ),
    HttpClient.mapRequest(HttpClientRequest.acceptJson),
    HttpClient.filterStatusOk
  )

  const failure = (action: string) => (cause: { readonly message: string }) =>
    new ForgeError({
      forge: kind,
      action,
      detail: cause.message,
      status: statusOf(cause),
      retryable: retryableCause(cause)
    })

  const get = <S extends Schema.Top>(action: string, path: string, schema: S) =>
    client.get(path).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)), Effect.mapError(failure(action)))

  const post = (action: string, path: string, body: Schema.Json) =>
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.bodyJsonUnsafe(body),
      client.execute,
      Effect.asVoid,
      Effect.mapError(failure(action))
    )

  return {
    kind,
    cloneBase: config.cloneBase,
    pull: (repo, number) => get("read the pull request", `${base(repo)}/pulls/${number}`, Pull),
    files: (repo, number) => get("list changed files", `${base(repo)}/pulls/${number}/files`, Schema.Array(File)),
    labels: (repo) => get("list labels", `${base(repo)}/labels`, Schema.Array(Label)),
    addLabels: (repo, number, labels) =>
      post("add labels", `${base(repo)}/issues/${number}/labels`, {
        labels: kind === "gitea" ? labels.map((label) => label.id) : labels.map((label) => label.name)
      }),
    comment: (repo, number, body) => post("comment", `${base(repo)}/issues/${number}/comments`, { body }),
    closePull: (repo, number) =>
      HttpClientRequest.patch(`${base(repo)}/pulls/${number}`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ state: "closed" }),
        client.execute,
        Effect.asVoid,
        Effect.mapError(failure("close the pull request"))
      ),
    openIssues: (repo) =>
      Effect.map(
        get("list open issues", `${base(repo)}/issues?state=open&per_page=50`, Schema.Array(IssueRow)),
        (rows) => rows.filter((row) => Predicate.isNullish(row.pull_request)).map(issueOf)
      ),
    updateIssue: (repo, number, change) =>
      HttpClientRequest.patch(`${base(repo)}/issues/${number}`).pipe(
        HttpClientRequest.bodyJsonUnsafe(change),
        client.execute,
        Effect.asVoid,
        Effect.mapError(failure("update an issue"))
      ),
    branchHead: (repo, branch) =>
      get("read the branch", `${base(repo)}/branches/${branch}`, Branch).pipe(
        Effect.flatMap((found) => {
          const sha = found.commit.id ?? found.commit.sha

          return sha === undefined
            ? Effect.fail(
                new ForgeError({
                  forge: kind,
                  action: "read the branch",
                  detail: `${branch} has no commit`,
                  status: null,
                  retryable: false
                })
              )
            : Effect.succeed(sha)
        })
      ),
    setStatus: (repo, sha, status) =>
      post("set a commit status", `${base(repo)}/statuses/${sha}`, {
        state: status.state,
        context: status.context,
        description: status.description,
        target_url: status.targetUrl
      }),
    createIssue: (repo, issue) =>
      HttpClientRequest.post(`${base(repo)}/issues`).pipe(
        HttpClientRequest.bodyJsonUnsafe(issue),
        client.execute,
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Created)),
        Effect.mapError(failure("open an issue"))
      ),
    openPulls: (repo) =>
      get("list open pull requests", `${base(repo)}/pulls?state=open&limit=50`, Schema.Array(OpenPull)),
    closedPulls: (repo) =>
      get("list closed pull requests", `${base(repo)}/pulls?state=closed&limit=20`, Schema.Array(OpenPull)),
    createPull: (repo, pull) =>
      HttpClientRequest.post(`${base(repo)}/pulls`).pipe(
        HttpClientRequest.bodyJsonUnsafe(pull),
        client.execute,
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Created)),
        Effect.mapError(failure("open a pull request"))
      ),
    feedback: Effect.fnUntraced(function* (repo, number) {
      const comments = yield* get(
        "read comments",
        `${base(repo)}/issues/${number}/comments`,
        Schema.Array(IssueComment)
      )

      const reviews = yield* get("read reviews", `${base(repo)}/pulls/${number}/reviews`, Schema.Array(Review))

      const inline = yield* Effect.forEach(reviews, (review) =>
        get(
          "read review comments",
          `${base(repo)}/pulls/${number}/reviews/${review.id}/comments`,
          Schema.Array(ReviewComment)
        )
      )

      return [
        ...comments.map((comment) => ({
          source: `comment ${comment.id}`,
          author: comment.user.login,
          text: comment.body
        })),
        ...reviews.flatMap((review) =>
          review.body === null || String.trim(review.body) === ""
            ? []
            : [{ source: `review ${review.id}`, author: review.user.login, text: `${review.state}: ${review.body}` }]
        ),
        ...inline.flat().map((comment) => ({
          source: `review comment ${comment.id}`,
          author: comment.user.login,
          text: `on ${comment.path}${comment.position === undefined || comment.position === null ? "" : ` line ${comment.position}`}: ${comment.body}`
        }))
      ]
    })
  }
}

export class Forges extends Context.Service<Forges, { get(kind: ForgeKind): Client }>()("tether/server/Forges") {
  static readonly layer = (configs: { readonly gitea: ForgeConfig; readonly github: ForgeConfig }) =>
    Layer.effect(
      Forges,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient
        const gitea = makeClient("gitea", configs.gitea, http)
        const github = makeClient("github", configs.github, http)

        return Forges.of({ get: (kind) => (kind === "gitea" ? gitea : github) })
      })
    )
}
