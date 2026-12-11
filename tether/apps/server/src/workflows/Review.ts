import { RunFailed } from "@tether/client"
import { Effect, Schema, String } from "effect"
import { Workflow } from "effect/workflow"
import { ForgeKind } from "../Forge.ts"
import { closeOnFailure, recorded, run } from "../Steps.ts"
import { pullLoop } from "./Change.ts"

export const Review = Workflow.make("Review", {
  payload: {
    requestId: Schema.String,
    forge: ForgeKind,
    owner: Schema.String,
    repo: Schema.String,
    model: Schema.String,
    checkInSeconds: Schema.Finite,
    checkIns: Schema.Finite
  },
  success: Schema.Struct({ pull: Schema.Finite, rounds: Schema.Finite, ended: Schema.String }),
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const instructions = [
  "You are tether, a senior engineer doing a nightly architecture review in a disposable Linux box.",
  "The repository is checked out at /work/repo on your own branch, with its dependencies installed; its AGENTS.md is the house rulebook and docs/ explains the design.",
  "Read AGENTS.md first, then read the code across apps/ and packages/ the way a reviewer would: compare how the same job is done in different places.",
  "Look for architectural problems, above all inconsistencies (two patterns for one job, a package doing another package's work, names that disagree) and code that does not follow Effect the way AGENTS.md and the rest of the code do (services, layers, Schema at boundaries, typed errors, no Promise or try/catch islands, no hand-written HTTP where Effect RPC belongs).",
  "Your box has no network: tether installed the dependencies before cutting it off, so do not run installs. To check how Effect, Bun or moon say a thing should be done, use read_web_page on their docs.",
  "Ignore formatting and anything the linter already enforces. Prefer a few findings that matter over a long list.",
  "Write your findings to docs/reviews/architecture-<today's date, YYYY-MM-DD>.md: for each finding, what is wrong with file paths and line numbers, why it matters, and exactly what to change, most important first.",
  "Then fix the one or two findings that are small, safe and clearly right, following AGENTS.md, and run that project's checks (`bun run moon run <project>:check --concurrency 2`) until they pass. Leave larger findings as recommendations in the document.",
  "Commit with a clear message (git commit). Do not push; tether pushes your branch and opens the pull request.",
  "Finish by calling decide with a pull request title and a summary for Shane: the findings in order, which ones you fixed, and what you recommend doing next."
].join(" ")

export const reading = {
  allow: ["effect.website", "*.effect.website", "bun.com", "bun.sh", "moonrepo.dev"],
  limit: 20_000
}

const tail = (text: string, lines: number): string => String.split("\n")(String.trim(text)).slice(-lines).join("\n")

const checked = (title: string, result: { readonly exitCode: number; readonly stdout: string }) =>
  `${title}: exit ${result.exitCode}\n${tail(result.stdout, 40)}`

const moon = "MOON_TOOLCHAIN_FORCE_GLOBALS=1 bun run moon run"

const prepare = Effect.fnUntraced(function* (box: string) {
  const installed = yield* run(
    box,
    "install",
    "set -o pipefail; cd repo && bun install --frozen-lockfile 2>&1 | tail -5",
    true
  )

  const linted = yield* run(
    box,
    "typecheck and lint",
    `set -o pipefail; cd repo && ${moon} :typecheck :lint --concurrency 4 2>&1 | tail -80`,
    true
  )

  const tested = yield* run(
    box,
    "fast tests",
    `set -o pipefail; cd repo && ${moon} :test-pure :test-logic --concurrency 4 2>&1 | tail -80`,
    true
  )

  return [
    checked("bun install", installed.value),
    checked("typecheck and lint", linted.value),
    checked("fast tests (test-pure and test-logic)", tested.value)
  ].join("\n\n")
})

export const ReviewLayer = Review.toLayer(
  Effect.fn("Review")(
    function* (input, executionId) {
      return yield* pullLoop(input, executionId, {
        instructions,
        prepare,
        firstPrompt: (prepared) =>
          `Tonight's architecture review of ${input.owner}/${input.repo}. Before you start, tether ran the checks:\n\n${prepared}\n\nIf a check failed, say so in the review and treat the failure as a finding.`,
        body: (summary) => `${summary}\n\nNightly architecture review of ${input.owner}/${input.repo}.`,
        sealed: true,
        reading
      })
    },
    closeOnFailure,
    recorded("Review")
  )
)

export const reviewRequest = (repo: { readonly owner: string; readonly repo: string }, day: string) =>
  `review:${repo.owner}/${repo.repo}@${day}`

export const isReviewOf = (repo: { readonly owner: string; readonly repo: string }, requestId: string) =>
  String.startsWith(`review:${repo.owner}/${repo.repo}@`)(requestId)
