import { IssueNumber } from "./Forge.ts"
import { GitHubLogin } from "./Forge.ts"
import { type Duration, Effect, Layer, Schedule } from "effect"
import { Forges, type Repo } from "./Forge.ts"
import { IssueTriage } from "./workflows/Issue.ts"

export type IssueWatchOptions = {
  readonly repos: Effect.Effect<ReadonlyArray<Repo>, { readonly message: string }>
  readonly model: string
  readonly changeModel: string
  readonly console: string
  readonly every: Duration.Input
  readonly checkInSeconds: number
  readonly checkIns: number
}

const triageAll = Effect.fn("Issues.triageAll")(function* (options: IssueWatchOptions) {
  const forge = (yield* Forges).get("github")
  const repos = yield* options.repos
  yield* Effect.forEach(
    repos,
    Effect.fnUntraced(function* (repo) {
      const issues = yield* forge.openIssues(repo)
      yield* Effect.forEach(
        issues,
        (issue) =>
          IssueTriage.execute(
            {
              requestId: `issue:github:${repo.owner}/${repo.repo}#${issue.number}`,
              owner: repo.owner,
              repo: repo.repo,
              number: IssueNumber.make(issue.number),
              title: issue.title,
              body: issue.body,
              author: GitHubLogin.make(issue.author),
              labels: issue.labels,
              model: options.model,
              changeModel: options.changeModel,
              console: options.console,
              checkInSeconds: options.checkInSeconds,
              checkIns: options.checkIns
            },
            { discard: true }
          ),
        { discard: true }
      )
    }),
    { discard: true }
  )
})

export const IssueWatch = (options: IssueWatchOptions) =>
  Layer.effectDiscard(
    Effect.forkScoped(
      triageAll(options).pipe(
        Effect.catch((error) => Effect.logWarning(`watching GitHub issues failed: ${error.message}`)),
        Effect.repeat(Schedule.spaced(options.every))
      )
    )
  )
