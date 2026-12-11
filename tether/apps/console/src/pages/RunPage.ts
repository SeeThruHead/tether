import {
  type AgentTurn,
  AgentSummary,
  AgentTranscript,
  BackLink,
  EmptyState,
  History,
  RunHeader,
  Section,
  Stack,
  StuckBanner,
  type StuckTone,
  Timeline,
  duration
} from "@effect-workflow/ui"
import type { RunDetail, StepView } from "@tether/client"
import { String } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"
import { Message } from "../app/messages.ts"
import type { Model } from "../app/model.ts"
import { bannersOf } from "../lib/banners.ts"
import { toExecution } from "../lib/execution.ts"
import { costOf, relations, runEnd, transcriptOf, type Turn } from "../lib/view.ts"

const copy = (text: string): Message => Message.CopiedText({ text })

const stuckTones: Readonly<Record<"calm" | "warn" | "alarm", StuckTone>> = {
  calm: "waiting",
  warn: "retrying",
  alarm: "failed"
}

const roleOf = (role: string): AgentTurn["role"] => {
  if (role === "assistant" || role === "model turn") return "model"

  if (role === "tool call") return "tool call"

  if (role === "tool result") return "tool result"

  return "user"
}

const turnOf = (turn: Turn): AgentTurn => ({
  role: roleOf(turn.role),
  text: turn.role === "model turn" && turn.text === "" ? `thought for ${duration(turn.ms)}` : turn.text,
  ms: turn.ms,
  ...(turn.tool === "" ? {} : { tool: turn.tool }),
  ...(turn.failed ? { failed: true } : {})
})

const agentFacts = (step: StepView): ReadonlyArray<string> => {
  const cost = costOf(step)
  const calls = transcriptOf(step).filter((turn) => turn.role === "tool call")

  return [
    step.detail,
    `${calls.length} tool calls, ${calls.filter((turn) => turn.failed).length} failed`,
    ...(cost === null ? [] : [`$${cost.toFixed(4)}`])
  ]
}

const agentSection = (model: Model, detail: RunDetail, h: HtmlBuilder<Message>): ReadonlyArray<Html> => {
  const step = detail.steps.find((candidate) => candidate.name === model.selected)

  if (step === undefined) return []

  if (!String.startsWith("agent")(step.name)) return []

  return [
    Section(h, {
      title: `${step.name}: conversation`,
      children: [
        AgentSummary(h, {
          facts: agentFacts(step),
          conversation: `conversation ${String.slice(0, 8)(detail.run.id)}/${step.name}`
        }),
        AgentTranscript(h, { turns: transcriptOf(step).map(turnOf) })
      ]
    })
  ]
}

const relatedSection = (detail: RunDetail, h: HtmlBuilder<Message>): ReadonlyArray<Html> => {
  const links = relations(detail)

  if (links.length === 0) return []

  return [
    Section(h, {
      title: "Related",
      children: [
        Stack(h, {
          gap: 6,
          children: links.map((link) => h.a([h.Href(link.href), h.Target("_blank")], [link.label]))
        })
      ]
    })
  ]
}

const spend = (detail: RunDetail): string => (detail.run.cost === null ? "none" : `$${detail.run.cost.toFixed(4)}`)

export const RunPage = (model: Model, h: HtmlBuilder<Message>): Html => {
  const detail = model.detail

  if (!model.loaded) return EmptyState(h, { text: "Connecting…" })

  if (detail === null) return EmptyState(h, { text: "No such run." })

  const run = toExecution(detail)
  const end = runEnd(detail.run, model.now)
  const live = detail.run.endedAt === null

  return Stack(h, {
    gap: 16,
    children: [
      BackLink(h, { label: "All runs", href: "#/" }),
      RunHeader(h, {
        run,
        now: end,
        actions: live
          ? [{ label: model.paused ? "Paused · resume" : "● Live updates", onPress: Message.TogglePaused() }]
          : [],
        extraFacts: [["Model spend", spend(detail)]],
        onCopy: copy
      }),
      ...bannersOf(detail, model.now).map((banner) =>
        StuckBanner(h, { tone: stuckTones[banner.tone], title: banner.title, text: banner.text })
      ),
      Timeline(h, {
        groups: run.groups,
        range: { start: run.startedAt, end },
        now: end,
        boots: run.boots,
        selected: model.selected,
        newestFirst: model.lanesNewestFirst,
        onSelect: (id) => Message.SelectedGroup({ id }),
        onToggleOrder: Message.ToggledLaneOrder(),
        onCopy: copy
      }),
      ...agentSection(model, detail, h),
      History(h, {
        run,
        now: end,
        view: model.historyView,
        newestFirst: model.newestFirst,
        open: model.openEvent,
        onView: (view) => Message.PickedHistoryView({ view }),
        onToggleOrder: Message.ToggledOrder(),
        onOpen: (n) => Message.OpenedEvent({ n }),
        onCopy: copy
      }),
      ...relatedSection(detail, h)
    ]
  })
}
