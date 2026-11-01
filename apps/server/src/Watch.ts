import { Array, type Duration, Effect, Layer, Option, Schedule } from "effect"
import { type Feedback, Forges, type Repo } from "./Forge.ts"
import { signal } from "./Signal.ts"
import { Change, closed, merged } from "./workflows/Change.ts"
import { Label } from "./workflows/Label.ts"

const runIn = (body: string | null | undefined): Option.Option<string> =>
  Option.fromNullishOr(/tether run ([0-9a-f]{32})/.exec(body ?? "")?.[1])

const bot = "tether-bot"

const label = Effect.fn("Watch.label")(function* (
  repo: Repo,
  pull: { readonly number: number; readonly sha: string },
  model: string
) {
  yield* Label.execute(
    {
      requestId: `${repo.owner}/${repo.repo}#${pull.number}@${pull.sha}`,
      owner: repo.owner,
      repo: repo.repo,
      number: pull.number,
      forge: "gitea",
      model
    },
    { discard: true }
  )
})

const feed = Effect.fn("Watch.feed")(function* (repo: Repo, number: number, runId: string) {
  const forge = (yield* Forges).get("gitea")
  const feedback = yield* forge.feedback(repo, number)
  const fromPeople = Array.filter(feedback, (item: Feedback) => item.author !== bot)
  yield* Effect.forEach(fromPeople, (item) =>
    signal(Change, runId, { text: `${item.author} ${item.text}`, source: item.source })
  )
})

const sweep = Effect.fn("Watch.sweep")(function* (repos: ReadonlyArray<Repo>, model: string) {
  const forge = (yield* Forges).get("gitea")
  yield* Effect.forEach(
    repos,
    Effect.fnUntraced(function* (repo) {
      const open = yield* forge.openPulls(repo)
      yield* Effect.forEach(open, (pull) =>
        Option.match(runIn(pull.body), {
          onNone: () => label(repo, { number: pull.number, sha: pull.head.sha }, model),
          onSome: (runId) => feed(repo, pull.number, runId)
        })
      )
      const done = yield* forge.closedPulls(repo)
      yield* Effect.forEach(done, (pull) =>
        Option.match(runIn(pull.body), {
          onNone: () => Effect.void,
          onSome: (runId) =>
            signal(Change, runId, {
              text:
                pull.merged === true
                  ? `${merged} the pull request was merged`
                  : `${closed} the pull request was closed`,
              source: `pull ${pull.number} ${pull.merged === true ? "merged" : "closed"}`
            })
        })
      )
    })
  )
})

export const GiteaWatch = (options: {
  readonly repos: ReadonlyArray<Repo>
  readonly model: string
  readonly every: Duration.Input
}) =>
  Layer.effectDiscard(
    Effect.forkScoped(
      sweep(options.repos, options.model).pipe(
        Effect.catch((error) => Effect.logWarning(`watching Gitea failed: ${error.message}`)),
        Effect.repeat(Schedule.spaced(options.every))
      )
    )
  )
