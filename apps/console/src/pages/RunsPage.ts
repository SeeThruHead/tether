import { String } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"
import { Chip } from "../components/controls/Chip.ts"
import { SearchField } from "../components/controls/SearchField.ts"
import { Select } from "../components/controls/Select.ts"
import { EmptyState } from "../components/data/EmptyState.ts"
import { Badge, LiveDot, Mono, StatusPill } from "../components/data/Labels.ts"
import { Table } from "../components/data/Table.ts"
import { Card } from "../components/layout/Card.ts"
import { PageHeader } from "../components/layout/PageHeader.ts"
import { Stack } from "../components/layout/Stack.ts"
import { Message } from "../app/messages.ts"
import type { Model } from "../app/model.ts"
import { clock, stateOf } from "../lib/view.ts"
import { counts, filters, nowOrResult, shown, took, workflows } from "./props.ts"

export const RunsPage = (model: Model, h: HtmlBuilder<Message>): Html => {
  const runs = model.runs ?? []
  const tally = counts(runs)
  const visible = shown(runs, model.filter, model.workflow)

  return Stack(h, {
    gap: 14,
    children: [
      PageHeader(h, {
        title: [`${runs.length} runs`, LiveDot(h, { paused: false })],
        actions: [
          SearchField(h, {
            label: "Search runs",
            value: model.typed,
            placeholder: "Search runs, steps, transcripts, tool calls, events…",
            onInput: (text) => Message.Typed({ text })
          })
        ]
      }),
      Stack(h, {
        direction: "row",
        gap: 8,
        children: [
          ...filters.map((filter) =>
            Chip(h, {
              label: filter,
              count: tally[filter],
              pressed: model.filter === filter,
              onPress: Message.Filtered({ filter })
            })
          ),
          Select(h, {
            label: "Filter by workflow",
            value: model.workflow,
            options: workflows(runs).map((name) => ({ value: name, label: name === "all" ? "all workflows" : name })),
            onChange: (workflow) => Message.PickedWorkflow({ workflow })
          })
        ]
      }),
      model.runs === null
        ? EmptyState(h, { text: "Connecting…" })
        : visible.length === 0
          ? EmptyState(h, { text: "No runs match." })
          : Card(h, {
              flush: true,
              children: [
                Table(h, {
                  label: "Runs",
                  columns: [
                    { label: "State" },
                    { label: "Workflow" },
                    { label: "Trigger" },
                    { label: "Started" },
                    { label: "Took", align: "number" },
                    { label: "Steps", align: "number" },
                    { label: "Model", align: "number" },
                    { label: "Now / result", align: "clip" }
                  ],
                  rows: visible.map((run) => ({
                    key: run.id,
                    onOpen: Message.Opened({ id: run.id }),
                    cells: [
                      Stack(h, {
                        direction: "row",
                        gap: 6,
                        children: [
                          StatusPill(h, { state: stateOf(run) }),
                          ...(run.resumes > 0 ? [Badge(h, { text: `resumed ${run.resumes}×`, tone: "alarm" })] : [])
                        ]
                      }),
                      Stack(h, {
                        gap: 2,
                        children: [h.span([], [run.workflow]), Mono(h, { text: String.slice(0, 12)(run.id) })]
                      }),
                      run.trigger,
                      clock(run.startedAt),
                      took(run, model.now),
                      run.steps.toString(),
                      run.cost === null ? "" : `$${run.cost.toFixed(4)}`,
                      nowOrResult(run)
                    ]
                  }))
                })
              ]
            })
    ]
  })
}
