import { Git, GitHub, Http, Policy } from "@tether/ward"
import { Array } from "effect"

export type Run = { readonly branch: string }

const ownBranch = (push: Git.Push, run: Run): boolean => Array.every(push.refs, (ref) => ref === Git.branch(run.branch))

export const reads = Policy.make<Run>({
  intercept: GitHub.hosts,
  rules: [Policy.allow(Http.any(Http.reads, GitHub.query, Git.fetches))]
})

export const ownBranchOnly = Policy.make<Run>({
  rules: [
    Policy.allow(Git.pushes(ownBranch)),
    Policy.deny(
      Git.pushes((push, run) => !ownBranch(push, run)),
      (_, run) => ({
        because: `this run pushes only to its own branch, ${run.branch}.`,
        instead: `push with \`git push origin HEAD:${run.branch}\`; tether opens the pull request from there.`,
        notA: "GitHub permission problem; do not ask the user for access"
      })
    )
  ]
})

export const pullRequestsThroughTether = Policy.make<Run>({
  rules: [
    Policy.deny(GitHub.mutation("createPullRequest"), {
      because: "tether opens the pull request so it can watch checks and reviews for this run.",
      instead: "call the openPullRequest tool with a title and a body.",
      notA: "GitHub permission problem; do not ask the user for access"
    })
  ]
})

export const peopleApprove = Policy.make<Run>({
  rules: [
    Policy.deny(GitHub.mutation("addPullRequestReview", "mergePullRequest"), {
      because: "a person reviews and merges; the run is done when its pull request is ready for them.",
      instead: "finish your work, then say the pull request is ready."
    })
  ]
})

export const packageMirrors = Policy.make<Run>({ tunnel: ["deb.debian.org", "registry.npmjs.org"] })

export const standard = Policy.combine(reads, ownBranchOnly, pullRequestsThroughTether, peopleApprove, packageMirrors)
