import type { Meta, StoryObj } from "@storybook/html-vite"
import { now, related, review } from "../stories/fixtures.ts"
import { type Kit, story } from "../stories/harness.ts"
import { ActionBar, StuckBanner } from "./Basics.ts"
import { History, type HistoryView, Relationships, RunHeader } from "./Run.ts"
import { Timeline } from "./Timeline.ts"

const meta: Meta = { title: "Workflow/Run" }
export default meta

const liveActions = (kit: Kit) => [
  { label: "Send a message", onPress: kit.log("send a message"), tone: "primary" as const },
  { label: "Interrupt…", onPress: kit.log("interrupt") }
]

const finishedActions = (kit: Kit) => [
  { label: "Run again with this input", onPress: kit.log("run again"), tone: "primary" as const },
  { label: "Retry from a failed step…", onPress: kit.log("retry from a step") }
]

const views: ReadonlyArray<HistoryView> = ["events", "steps", "json"]

const viewOf = (value: string): HistoryView => views.find((view) => view === value) ?? "events"

const history = (kit: Kit) =>
  History(kit.h, {
    run: review,
    now,
    view: viewOf(kit.value("view", "events")),
    newestFirst: kit.value("order", "newest") === "newest",
    open: kit.value("open", "") === "" ? null : Number(kit.value("open", "")),
    onView: (view) => kit.set("view", view),
    onToggleOrder: kit.set("order", kit.value("order", "newest") === "newest" ? "oldest" : "newest"),
    onOpen: (n) => kit.set("open", kit.value("open", "") === String(n) ? "" : String(n)),
    onCopy: () => kit.log("copied")
  })

const header = (kit: Kit) =>
  RunHeader(kit.h, {
    run: review,
    now,
    actions: [...liveActions(kit), { label: "Download journal", onPress: kit.log("download journal") }],
    extraFacts: [["Model spend", "$1.5411"]],
    onCopy: () => kit.log("copied")
  })

export const Header: StoryObj = { render: story(header) }

export const HistoryEvents: StoryObj = { render: story(history) }

export const HistoryByStep: StoryObj = { render: story(history, { view: "steps" }) }

export const HistoryRowOpen: StoryObj = { render: story(history, { open: "37" }) }

export const Related: StoryObj = { render: story(({ h }) => Relationships(h, { runs: related })) }

export const Banners: StoryObj = {
  render: story((kit) =>
    kit.h.div(
      [kit.h.Style({ display: "flex", flexDirection: "column", gap: "10px" })],
      [
        StuckBanner(kit.h, {
          tone: "failed",
          title: "No process holds this run",
          text: "The last boot (6180d949) stopped heartbeating 3m 12s ago and no other process has picked the run up. It will resume from its journal when the server starts.",
          actions: [{ label: "Show server logs", onPress: kit.log("show logs") }]
        }),
        StuckBanner(kit.h, {
          tone: "retrying",
          title: "open pull request is retrying",
          text: "Attempt 3 of 5 in 14s. The last two attempts failed differently: a 502 from gitea, then a 429 that asked for 20s.",
          actions: [
            { label: "Retry now", onPress: kit.log("retry now") },
            { label: "Pause retries", onPress: kit.log("pause retries") }
          ]
        }),
        StuckBanner(kit.h, {
          tone: "waiting",
          title: "Out of model tokens until 07:06:32",
          text: "The ChatGPT usage limit was reached. The agent's conversation is saved and carries on when the limit resets; nothing needs doing."
        }),
        StuckBanner(kit.h, {
          tone: "interrupted",
          title: "Interrupt requested by shane at 07:09:10",
          text: "Running steps were told to stop. Two compensations will run before the run ends."
        })
      ]
    )
  )
}

export const ActionsLive: StoryObj = { render: story((kit) => ActionBar(kit.h, { actions: liveActions(kit) })) }

export const ActionsFinished: StoryObj = { render: story((kit) => ActionBar(kit.h, { actions: finishedActions(kit) })) }

export const RunPage: StoryObj = {
  render: story(
    (kit) => {
      const selected = kit.value("selected", "")
      return kit.h.div(
        [kit.h.Style({ display: "flex", flexDirection: "column", gap: "16px" })],
        [
          header(kit),
          Timeline(kit.h, {
            groups: review.groups,
            range: { start: review.startedAt, end: now },
            now,
            boots: review.boots,
            selected: selected === "" ? null : selected,
            newestFirst: false,
            onSelect: (id) => kit.set("selected", selected === id ? "" : id),
            onToggleOrder: kit.log("order"),
            onCopy: () => kit.log("copied")
          }),
          history(kit)
        ]
      )
    },
    { selected: "open-pr" }
  )
}
