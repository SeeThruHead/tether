import { BackLink } from "../components/controls/Button.ts"
import type { RunDetail } from "@tether/api"
import { DateTime, String } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"
import { Button, LinkButton } from "../components/controls/Button.ts"
import { Chip } from "../components/controls/Chip.ts"
import { Select } from "../components/controls/Select.ts"
import { CodeBlock } from "../components/data/CodeBlock.ts"
import { EmptyState } from "../components/data/EmptyState.ts"
import { Badge, LiveDot, Mono, Muted, StatusPill } from "../components/data/Labels.ts"
import { AttemptList } from "../components/data/AttemptList.ts"
import { Banner } from "../components/data/Banner.ts"
import { bannersOf } from "../lib/banners.ts"
import { StepList } from "../components/data/StepList.ts"
import { Table } from "../components/data/Table.ts"
import { Gantt } from "../components/data/Gantt.ts"
import { layout } from "../inspector/layout.ts"
import type { Group } from "../inspector/model.ts"
import { fromRun } from "../inspector/tether.ts"
import { Transcript } from "../components/data/Transcript.ts"
import { Card } from "../components/layout/Card.ts"
import { Columns } from "../components/layout/Columns.ts"
import { Disclosure } from "../components/layout/Disclosure.ts"
import { FieldGrid } from "../components/layout/FieldGrid.ts"
import { PageHeader } from "../components/layout/PageHeader.ts"
import { Section } from "../components/layout/Section.ts"
import { Stack } from "../components/layout/Stack.ts"
import { Tabs } from "../components/layout/Tabs.ts"
import { Message } from "../app/messages.ts"
import type { Model, Tab } from "../app/model.ts"
import {
  clock,
  costOf,
  duration,
  json,
  relations,
  runEnd,
  stateOf,
  stepStatus,
  stdoutOf,
  transcriptOf,
  type Turn
} from "../lib/view.ts"
import { history, historyTint, historyTone } from "./props.ts"

const pretty = (text: string | null): string => (text === null ? "" : JSON.stringify(json(text), null, 2))

const tabs: ReadonlyArray<{ readonly id: Tab; readonly label: string }> = [
  { id: "timeline", label: "Timeline" },
  { id: "steps", label: "Steps" },
  { id: "history", label: "History" },
  { id: "agent", label: "Agent" },
  { id: "related", label: "Related" },
  { id: "json", label: "JSON" }
]

const attemptsOf = (detail: RunDetail, name: string) => detail.attempts.filter((attempt) => attempt.step === name)

const attemptBadges = (h: HtmlBuilder<Message>, recorded: number, counted: number): ReadonlyArray<Html> => {
  if (recorded > 1) return [Badge(h, { text: `${recorded} attempts`, tone: "warn" })]
  if (recorded === 0 && counted > 1) return [Badge(h, { text: `ran ${counted}× (interrupted)`, tone: "alarm" })]
  return []
}

const stepsView = (detail: RunDetail, end: number, h: HtmlBuilder<Message>): Html =>
  StepList(h, {
    steps: detail.steps.map((step) => {
      const cost = costOf(step)
      const out = stdoutOf(step)
      const turns = transcriptOf(step)
      const attempts = attemptsOf(detail, step.name)
      return {
        key: step.name,
        name: step.name,
        status: stepStatus(step),
        detail: step.detail,
        took: step.status === "running" ? duration(end - step.startedAt) : duration(step.ms),
        badges: [
          ...(stepStatus(step) === "accepted" ? [Badge(h, { text: "failed, run carried on", tone: "warn" })] : []),
          ...attemptBadges(h, attempts.length, step.attempts),
          ...(cost === null ? [] : [Badge(h, { text: `$${cost.toFixed(4)}` })])
        ],
        body: [
          ...(attempts.length === 0 ? [] : [AttemptList(h, { step: step.name, attempts, now: end })]),
          ...(out === "" ? [] : [CodeBlock(h, { text: out })]),
          ...(turns.length === 0 ? [] : [Transcript(h, { turns })]),
          Disclosure(h, { summary: ["Step output"], children: [CodeBlock(h, { text: pretty(step.output) })] })
        ]
      }
    })
  })

const historyView = (model: Model, detail: RunDetail, h: HtmlBuilder<Message>): Html => {
  const rows = history(detail, model.newestFirst)
  const kinds = ["all", ...new Set(rows.map((row) => row.kind))]
  const visible = rows.filter((row) => model.eventKind === "all" || row.kind === model.eventKind)

  return Section(h, {
    title: "History",
    actions: [
      Button(h, {
        label: model.newestFirst ? "Newest first" : "Oldest first",
        onPress: Message.ToggledOrder(),
        tone: "quiet"
      }),
      Select(h, {
        label: "Filter by kind",
        value: model.eventKind,
        options: kinds.map((kind) => ({ value: kind, label: kind })),
        onChange: (kind) => Message.PickedKind({ kind })
      })
    ],
    children: [
      Card(h, {
        flush: true,
        children: [
          Table(h, {
            label: "Run history",
            columns: [{ label: "Time", align: "mono" }, { label: "Kind" }, { label: "Detail" }],
            rows: visible.map((row, index) => ({
              key: `${row.at}-${index}`,
              cells: [clock(row.at), Badge(h, { text: row.kind, tone: historyTone(row.kind) }), row.detail],
              ...(historyTint(row.kind) === undefined ? {} : { tint: historyTint(row.kind) ?? "" })
            }))
          })
        ]
      })
    ]
  })
}

const readable = (turns: ReadonlyArray<Turn>): ReadonlyArray<Turn> =>
  turns.map((turn) =>
    turn.role === "model turn" && turn.text === "" ? { ...turn, text: `thought for ${duration(turn.ms)}` } : turn
  )

const agentView = (detail: RunDetail, h: HtmlBuilder<Message>): Html => {
  const agents = detail.steps.filter((step) => String.startsWith("agent")(step.name))
  return agents.length === 0
    ? EmptyState(h, { text: "No agent steps in this run." })
    : Stack(h, {
        gap: 12,
        children: agents.map((step) =>
          Card(h, {
            children: [
              Stack(h, {
                gap: 8,
                children: [
                  Stack(h, {
                    direction: "row",
                    children: [h.b([], [step.name]), Muted(h, { children: [step.detail] })]
                  }),
                  Transcript(h, { turns: readable(transcriptOf(step)) })
                ]
              })
            ]
          })
        )
      })
}

const relatedView = (detail: RunDetail, h: HtmlBuilder<Message>): Html =>
  Card(h, {
    children: [
      Stack(h, {
        gap: 6,
        children: relations(detail).map((link) => h.a([h.Href(link.href), h.Target("_blank")], [link.label]))
      })
    ]
  })

const stepAttempts = (group: Group, detail: RunDetail, end: number, h: HtmlBuilder<Message>): ReadonlyArray<Html> => {
  const attempts = attemptsOf(detail, group.name)
  return attempts.length === 0 ? [] : [AttemptList(h, { step: group.name, attempts, now: end })]
}

const groupDetail = (group: Group, detail: RunDetail, end: number, h: HtmlBuilder<Message>): ReadonlyArray<Html> => [
  Stack(h, {
    gap: 6,
    children: [
      Stack(h, {
        direction: "row",
        gap: 8,
        children: [
          h.b([], [group.name]),
          Muted(h, {
            children: [`${group.kind} · ${group.status}${group.attempts > 1 ? ` · ran ${group.attempts}×` : ""}`]
          })
        ]
      }),
      CodeBlock(h, { text: group.detail === "" ? "(no detail)" : group.detail }),
      ...stepAttempts(group, detail, end, h)
    ]
  })
]

const tabView = (model: Model, detail: RunDetail, end: number, h: HtmlBuilder<Message>): Html => {
  switch (model.tab) {
    case "timeline":
      return Section(h, {
        title: "Timeline",
        actions: [
          Chip(h, {
            label: model.newestFirst ? "↓ Descending" : "↑ Ascending",
            pressed: false,
            onPress: Message.ToggledOrder()
          }),
          Chip(h, {
            label: model.hideIdle ? "Idle time hidden" : "Idle time shown",
            pressed: model.hideIdle,
            onPress: Message.ToggledIdle()
          }),
          ...(detail.run.endedAt === null
            ? [
                Chip(h, {
                  label: model.paused ? "Paused · resume" : "● Live updates",
                  pressed: !model.paused,
                  onPress: Message.TogglePaused()
                })
              ]
            : [])
        ],
        children: [
          Gantt(
            h,
            layout<Message>(fromRun(detail), {
              now: end,
              hideIdle: model.hideIdle,
              newestFirst: model.newestFirst,
              expanded: model.expanded,
              selected: model.selected,
              onSelect: (id) => Message.SelectedGroup({ id }),
              onToggle: (id) => Message.ToggledGroup({ id }),
              detail: (group: Group) => groupDetail(group, detail, end, h)
            })
          )
        ]
      })
    case "steps":
      return stepsView(detail, end, h)
    case "history":
      return historyView(model, detail, h)
    case "agent":
      return agentView(detail, h)
    case "related":
      return relatedView(detail, h)
    case "json":
      return Stack(h, {
        gap: 8,
        children: [
          Stack(h, {
            direction: "row",
            children: [
              LinkButton(h, {
                label: "Download JSON",
                href: `data:application/json,${encodeURIComponent(JSON.stringify(detail, null, 2))}`,
                download: `tether-run-${detail.run.id}.json`
              })
            ]
          }),
          CodeBlock(h, { text: JSON.stringify(detail, null, 2) })
        ]
      })
  }
}

const when = (at: number): string =>
  DateTime.formatLocal(DateTime.makeUnsafe(at), {
    locale: "en-US",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  })

export const RunPage = (model: Model, h: HtmlBuilder<Message>): Html => {
  const detail = model.detail
  if (!model.loaded) return EmptyState(h, { text: "Connecting…" })
  if (detail === null) return EmptyState(h, { text: "No such run." })

  const run = detail.run
  const state = stateOf(run)
  const end = runEnd(run, model.now)
  const live = run.endedAt === null

  return Stack(h, {
    gap: 16,
    children: [
      BackLink(h, { label: "All runs", href: "#/" }),
      PageHeader(h, {
        title: [
          StatusPill(h, { state }),
          run.workflow,
          Mono(h, { text: run.id }),
          ...(run.resumes > 0 ? [Badge(h, { text: `crashed and resumed ${run.resumes}×`, tone: "alarm" })] : [])
        ],
        meta: state === "running" || state === "waiting" ? [run.latest ?? ""] : [run.summary],
        actions: live ? [LiveDot(h, { paused: model.paused })] : []
      }),
      FieldGrid(h, {
        fields: [
          { label: "Started", value: when(run.startedAt) },
          { label: "Ended", value: run.endedAt === null ? "not yet" : when(run.endedAt) },
          { label: "Duration", value: duration(end - run.startedAt) },
          { label: "Trigger", value: run.trigger },
          { label: "Steps", value: run.steps.toString() },
          { label: "Model spend", value: run.cost === null ? "none" : `$${run.cost.toFixed(4)}` }
        ]
      }),
      Columns(h, {
        children: [
          Card(h, {
            children: [Disclosure(h, { summary: ["Input"], children: [CodeBlock(h, { text: pretty(detail.input) })] })]
          }),
          Card(h, {
            children: [
              Disclosure(h, {
                summary: [detail.error === null ? "Result" : "Error"],
                open: detail.error !== null,
                children: [
                  detail.error === null
                    ? CodeBlock(h, { text: pretty(detail.output) })
                    : CodeBlock(h, { text: detail.error, tone: "error" })
                ]
              })
            ]
          })
        ]
      }),
      ...bannersOf(detail, model.now).map((banner) => Banner(h, banner)),
      Tabs(h, {
        label: "Run views",
        tabs: tabs.map((tab) => ({
          label: tab.label,
          selected: model.tab === tab.id,
          onSelect: Message.PickedTab({ tab: tab.id }),
          ...(tab.id === "steps"
            ? { count: detail.steps.length }
            : tab.id === "agent"
              ? { count: detail.steps.filter((step) => String.startsWith("agent")(step.name)).length }
              : {})
        }))
      }),
      tabView(model, detail, end, h)
    ]
  })
}
