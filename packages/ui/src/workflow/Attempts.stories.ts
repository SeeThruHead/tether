import type { Meta, StoryObj } from "@storybook/html-vite"
import { now, pendingNow, pendingRetry, reviewGroups } from "../stories/fixtures.ts"
import { story } from "../stories/harness.ts"
import { AttemptList, PendingCard } from "./Attempts.ts"
import type { Group } from "./model.ts"

const meta: Meta = { title: "Workflow/Attempts" }
export default meta

const empty: Group = { id: "none", kind: "activity", name: "none", status: "queued", attempts: [], start: 0, end: null }

export const OpenPullRequest: StoryObj = {
  render: story(({ h, log }) =>
    AttemptList(h, { group: reviewGroups.at(8) ?? empty, now, onCopy: () => log("copied") })
  )
}

export const AgentAcrossACrash: StoryObj = {
  render: story(({ h }) => AttemptList(h, { group: reviewGroups.at(5) ?? empty, now }))
}

export const Pending: StoryObj = {
  render: story(({ h, log }) =>
    PendingCard(h, {
      group: pendingRetry,
      now: pendingNow,
      actions: [
        { label: "Retry now", onPress: log("retry now"), tone: "primary" },
        { label: "Pause retries", onPress: log("pause retries") },
        { label: "Give up", onPress: log("give up"), tone: "danger" }
      ]
    })
  )
}
