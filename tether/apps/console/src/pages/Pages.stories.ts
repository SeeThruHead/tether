import type { Story } from "../stories/mount.ts"
import type { Message } from "../app/messages.ts"
import { Model } from "../app/model.ts"
import { update } from "../app/update.ts"
import { view } from "../app/view.ts"
import { missingRunPage, runPage, runsPage } from "../sample/pages.ts"
import { crashed, failed, waiting } from "../sample/sample.fixtures.ts"
import { mount } from "../stories/mount.ts"

export default { title: "Pages", parameters: { layout: "fullscreen" } }

const page = (model: Model) => () => mount<Model, Message>({ Model, model, update, view }, false)

export const RunsList: Story = { render: page(runsPage({})) }

export const RunsWaitingOnly: Story = { render: page(runsPage({ filter: "waiting" })) }

export const RunsConnecting: Story = { render: page(runsPage({ runs: null })) }

export const RunsNoMatch: Story = { render: page(runsPage({ runs: [], typed: "nothing like this" })) }

export const RunCrashedTimeline: Story = { render: page(runPage(crashed, "timeline")) }

export const RunWaitingTimeline: Story = { render: page(runPage(waiting, "timeline")) }

export const RunWaitingIdleShown: Story = { render: page(runPage(waiting, "timeline", { hideIdle: false })) }

export const RunWaitingPaused: Story = { render: page(runPage(waiting, "timeline", { paused: true })) }

export const RunAgentExpanded: Story = {
  render: page(runPage(crashed, "timeline", { expanded: ["step agent"], selected: "step agent" }))
}

export const RunSteps: Story = { render: page(runPage(crashed, "steps")) }

export const RunHistory: Story = { render: page(runPage(crashed, "history")) }

export const RunAgent: Story = { render: page(runPage(crashed, "agent")) }

export const RunRelated: Story = { render: page(runPage(waiting, "related")) }

export const RunFailed: Story = { render: page(runPage(failed, "timeline")) }

export const RunMissing: Story = { render: page(missingRunPage) }
