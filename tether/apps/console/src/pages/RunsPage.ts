import { RunList } from "@effect-workflow/ui"
import type { RunSummary } from "@tether/client"
import type { Html, HtmlBuilder } from "foldkit/html"
import { Message } from "../app/messages.ts"
import type { Model } from "../app/model.ts"
import { runEnd, stateOf } from "../lib/view.ts"
import { counts, nowOrResult, recent, shown, took, workflows } from "./props.ts"

const row = (run: RunSummary, now: number) => ({
  id: run.id,
  workflow: run.workflow,
  status: stateOf(run),
  live: run.endedAt === null,
  trigger: run.trigger,
  startedAt: run.startedAt,
  took: took(run, now),
  tookMs: runEnd(run, now) - run.startedAt,
  steps: run.steps,
  restarts: run.resumes,
  spend: run.cost === null ? null : `$${run.cost.toFixed(4)}`,
  now: nowOrResult(run),
  onOpen: Message.Opened({ id: run.id })
})

export const RunsPage = (model: Model, h: HtmlBuilder<Message>): Html => {
  const runs = recent(model.runs ?? [], model.since, model.now)

  return RunList(h, {
    total: runs.length,
    counts: counts(runs),
    filter: model.filter,
    onFilter: (filter) => Message.Filtered({ filter }),
    since: model.since,
    onSince: (since) => Message.PickedSince({ since }),
    workflows: workflows(runs),
    workflow: model.workflow,
    onWorkflow: (workflow) => Message.PickedWorkflow({ workflow }),
    query: model.typed,
    onQuery: (text) => Message.Typed({ text }),
    rows: shown(runs, model.filter, model.workflow).map((run) => row(run, model.now)),
    now: model.now,
    loading: model.runs === null
  })
}
