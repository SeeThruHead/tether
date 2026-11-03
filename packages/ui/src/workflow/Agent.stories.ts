import type { Meta, StoryObj } from "@storybook/html-vite"
import { agentFacts, agentTurns, now, reviewGroups } from "../stories/fixtures.ts"
import { story } from "../stories/harness.ts"
import { AgentSummary, Transcript } from "./Agent.ts"
import { AttemptList } from "./Attempts.ts"

const meta: Meta = { title: "Workflow/Pi Durable" }
export default meta

export const AgentDrawer: StoryObj = {
  render: story(({ h }) => {
    const agent = reviewGroups.at(5)
    return h.div(
      [h.Style({ display: "flex", flexDirection: "column", gap: "12px" })],
      [
        AgentSummary(h, { facts: agentFacts, conversation: "conversation 90579c2f/agent" }),
        ...(agent === undefined ? [] : [AttemptList(h, { group: agent, now })]),
        Transcript(h, { turns: agentTurns })
      ]
    )
  })
}

export const TranscriptOnly: StoryObj = { render: story(({ h }) => Transcript(h, { turns: agentTurns })) }
