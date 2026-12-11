import type { RunDetail } from "@tether/client"
import { initial, type Model, type Tab } from "../app/model.ts"
import { now, runs, waiting } from "./sample.fixtures.ts"

export const runsPage = (overrides: Partial<Model> = {}): Model => ({ ...initial("#/", now), runs, ...overrides })

export const connectingRunsPage: Model = initial("#/", now)

export const runPage = (detail: RunDetail, tab: Tab = "timeline", overrides: Partial<Model> = {}): Model => ({
  ...initial(`#/runs/${detail.run.id}`, now),
  detail,
  loaded: true,
  tab,
  ...overrides
})

export const openingRunPage = (detail: RunDetail): Model => initial(`#/runs/${detail.run.id}`, now)

export const missingRunPage: Model = { ...initial("#/runs/0000", now), loaded: true }

export const waitingOneStepOn: RunDetail = { ...waiting, run: { ...waiting.run, steps: waiting.run.steps + 1 } }
