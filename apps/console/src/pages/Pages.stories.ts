import type { Story } from "../stories/mount.ts"
import type { RunDetail } from "@tether/api"
import type { Message } from "../app/messages.ts"
import { initial, Model, type Tab } from "../app/model.ts"
import { update } from "../app/update.ts"
import { view } from "../app/view.ts"
import { crashed, failed, now, runs, waiting } from "../sample/sample.ts"
import { mount } from "../stories/mount.ts"

export default { title: "Pages", parameters: { layout: "fullscreen" } }

const page = (model: Model) => () => mount<Model, Message>({ Model, model, update, view }, false)

const runsModel = (overrides: Partial<Model>): Model => ({ ...initial("#/", now), runs, ...overrides })

const runModel = (detail: RunDetail, tab: Tab, overrides: Partial<Model> = {}): Model => ({
  ...initial(`#/runs/${detail.run.id}`, now),
  detail,
  loaded: true,
  tab,
  ...overrides
})

export const RunsList: Story = { render: page(runsModel({})) }

export const RunsWaitingOnly: Story = { render: page(runsModel({ filter: "waiting" })) }

export const RunsConnecting: Story = { render: page(runsModel({ runs: null })) }

export const RunsNoMatch: Story = { render: page(runsModel({ runs: [], typed: "nothing like this" })) }

export const RunCrashedTimeline: Story = { render: page(runModel(crashed, "timeline")) }

export const RunWaitingTimeline: Story = { render: page(runModel(waiting, "timeline")) }

export const RunWaitingIdleShown: Story = { render: page(runModel(waiting, "timeline", { hideIdle: false })) }

export const RunWaitingPaused: Story = { render: page(runModel(waiting, "timeline", { paused: true })) }

export const RunAgentExpanded: Story = {
  render: page(runModel(crashed, "timeline", { expanded: ["step agent"], selected: "step agent" }))
}

export const RunSteps: Story = { render: page(runModel(crashed, "steps")) }

export const RunHistory: Story = { render: page(runModel(crashed, "history")) }

export const RunAgent: Story = { render: page(runModel(crashed, "agent")) }

export const RunRelated: Story = { render: page(runModel(waiting, "related")) }

export const RunFailed: Story = { render: page(runModel(failed, "timeline")) }

export const RunMissing: Story = { render: page({ ...initial("#/runs/0000", now), loaded: true }) }
