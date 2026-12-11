import { Array, type Duration, Effect, HashMap, Layer, Option, Ref, Schedule, String } from "effect"
import { RunsRepo } from "./RunsRepo.ts"
import { type Feedback, Forges, type Repo } from "./Forge.ts"
import { signal } from "./Signal.ts"
import { startRun } from "./Steps.ts"
import { Change, closed, merged } from "./workflows/Change.ts"
import { CodexReview } from "./workflows/CodexReview.ts"
import { Label } from "./workflows/Label.ts"
import { Review } from "./workflows/Review.ts"

const byName: Readonly<Record<string, typeof Review | typeof Change>> = { [Review._tag]: Review, [Change._tag]: Change }

const workflowOf = (name: string | undefined) => (name === undefined ? Change : (byName[name] ?? Change))

const tell = Effect.fnUntraced(function* (runId: string, message: { readonly text: string; readonly source: string }) {
  const found = yield* (yield* RunsRepo).find(runId)
  const workflow = workflowOf(Option.getOrUndefined(Option.map(found, (run) => run.run.workflow)))

  return yield* signal(workflow, runId, message)
})

const runIn = (body: string | null | undefined): Option.Option<string> =>
  Option.fromNullishOr(/tether run ([0-9a-f]{32})/.exec(body ?? "")?.[1])

const bot = "tether-bot"

const mention = /^@tether-bot\b\s*/

export type CodexOptions = {
  readonly repos: ReadonlyArray<Repo>
  readonly source: { readonly owner: string; readonly repo: string; readonly ref: string }
  readonly model: string
  readonly console: string
}

export type WatchOptions = {
  readonly repos: ReadonlyArray<Repo>
  readonly model: string
  readonly reviewSeconds: number
  readonly every: Duration.Input
  readonly codex?: CodexOptions
}

const isRequest = (item: Feedback): boolean => item.author !== bot && mention.test(String.trim(item.text))

const asked = Effect.fn("Watch.asked")(function* (repo: Repo, number: number, options: WatchOptions) {
  const feedback = yield* (yield* Forges).get("gitea").feedback(repo, number)
  yield* Effect.forEach(
    Array.filter(feedback, isRequest),
    (item) =>
      startRun(Change, {
        requestId: `${repo.owner}/${repo.repo}#${number}/${item.source}`,
        forge: "gitea",
        owner: repo.owner,
        repo: repo.repo,
        request: `${String.replace(mention, "")(String.trim(item.text))}\n\n(asked on pull request #${number})`,
        requestedBy: item.author,
        model: options.model,
        checkInSeconds: options.reviewSeconds,
        checkIns: 3
      }),
    { discard: true }
  )
})

const label = Effect.fn("Watch.label")(function* (
  repo: Repo,
  pull: { readonly number: number; readonly sha: string },
  model: string
) {
  yield* startRun(Label, {
    requestId: `${repo.owner}/${repo.repo}#${pull.number}@${pull.sha}`,
    owner: repo.owner,
    repo: repo.repo,
    number: pull.number,
    forge: "gitea",
    model
  })
})

const feed = Effect.fn("Watch.feed")(function* (repo: Repo, number: number, runId: string) {
  const forge = (yield* Forges).get("gitea")
  const feedback = yield* forge.feedback(repo, number)
  const fromPeople = Array.filter(feedback, (item: Feedback) => item.author !== bot)
  yield* Effect.forEach(fromPeople, (item) => tell(runId, { text: `${item.author} ${item.text}`, source: item.source }))
})

const keyOf = (repo: Repo) => `${repo.owner}/${repo.repo}`

const reviewPushes = Effect.fn("Watch.reviewPushes")(function* (
  codex: CodexOptions,
  seen: Ref.Ref<HashMap.HashMap<string, string>>
) {
  const forge = (yield* Forges).get("gitea")
  yield* Effect.forEach(
    codex.repos,
    Effect.fnUntraced(function* (repo) {
      const head = yield* forge.branchHead(repo, "main")
      const reviewed = yield* Ref.get(seen)
      const previous = HashMap.get(reviewed, keyOf(repo))

      if (Option.contains(previous, head)) return
      yield* startRun(CodexReview, {
        requestId: `codex:${keyOf(repo)}@${head}`,
        owner: repo.owner,
        repo: repo.repo,
        sha: head,
        base: Option.getOrNull(previous),
        codex: codex.source,
        model: codex.model,
        console: codex.console
      })
      yield* Ref.update(seen, HashMap.set(keyOf(repo), head))
    }),
    { discard: true }
  )
})

const sweep = Effect.fn("Watch.sweep")(function* (options: WatchOptions) {
  const forge = (yield* Forges).get("gitea")
  yield* Effect.forEach(
    options.repos,
    Effect.fnUntraced(function* (repo) {
      const open = yield* forge.openPulls(repo)
      yield* Effect.forEach(open, (pull) =>
        Option.match(runIn(pull.body), {
          onNone: () =>
            Effect.andThen(
              label(repo, { number: pull.number, sha: pull.head.sha }, options.model),
              asked(repo, pull.number, options)
            ),
          onSome: (runId) => feed(repo, pull.number, runId)
        })
      )
      const done = yield* forge.closedPulls(repo)
      yield* Effect.forEach(done, (pull) =>
        Option.match(runIn(pull.body), {
          onNone: () => Effect.void,
          onSome: (runId) =>
            tell(runId, {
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

export const GiteaWatch = (options: WatchOptions) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const seen = yield* Ref.make(HashMap.empty<string, string>())
      const pushes = options.codex === undefined ? Effect.void : reviewPushes(options.codex, seen)
      yield* Effect.forkScoped(
        Effect.andThen(sweep(options), pushes).pipe(
          Effect.catch((error) => Effect.logWarning(`watching Gitea failed: ${error.message}`)),
          Effect.repeat(Schedule.spaced(options.every))
        )
      )
    })
  )
