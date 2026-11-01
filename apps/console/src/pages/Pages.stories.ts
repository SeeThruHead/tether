import type { Meta, StoryObj } from "@storybook/html-vite"
import type { RunDetail } from "@tether/api"
import type { Message } from "../app/messages.ts"
import { initial, Model, type Tab } from "../app/model.ts"
import { update } from "../app/update.ts"
import { view } from "../app/view.ts"
import { crashed, failed, now, runs, waiting } from "../sample/sample.ts"
import { mount } from "../stories/mount.ts"

const meta: Meta = { title: "Pages", parameters: { layout: "fullscreen" } }

export default meta

const page = (model: Model) => () => mount<Model, Message>({ Model, model, update, view }, false)

const runsModel = (overrides: Partial<Model>): Model => ({ ...initial("#/", now), runs, ...overrides })

const runModel = (detail: RunDetail, tab: Tab, overrides: Partial<Model> = {}): Model => ({
  ...initial(`#/runs/${detail.run.id}`, now),
  detail,
  loaded: true,
  tab,
  ...overrides
})

export const RunsList: StoryObj = { render: page(runsModel({})) }

export const RunsWaitingOnly: StoryObj = { render: page(runsModel({ filter: "waiting" })) }

export const RunsConnecting: StoryObj = { render: page(runsModel({ runs: null })) }

export const RunsNoMatch: StoryObj = { render: page(runsModel({ runs: [], typed: "nothing like this" })) }

export const RunCrashedTimeline: StoryObj = { render: page(runModel(crashed, "timeline")) }

export const RunWaitingTimeline: StoryObj = { render: page(runModel(waiting, "timeline")) }

export const RunWaitingIdleShown: StoryObj = { render: page(runModel(waiting, "timeline", { hideIdle: false })) }

export const RunWaitingPaused: StoryObj = { render: page(runModel(waiting, "timeline", { paused: true })) }

export const RunAgentExpanded: StoryObj = {
  render: page(runModel(crashed, "timeline", { expanded: ["step agent"], selected: "step agent" }))
}

export const RunSteps: StoryObj = { render: page(runModel(crashed, "steps")) }

export const RunHistory: StoryObj = { render: page(runModel(crashed, "history")) }

export const RunAgent: StoryObj = { render: page(runModel(crashed, "agent")) }

export const RunRelated: StoryObj = { render: page(runModel(waiting, "related")) }

export const RunFailed: StoryObj = { render: page(runModel(failed, "timeline")) }

export const RunMissing: StoryObj = { render: page({ ...initial("#/runs/0000", now), loaded: true }) }
