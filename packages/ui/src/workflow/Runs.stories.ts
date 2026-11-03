import type { Meta, StoryObj } from "@storybook/html-vite"
import { type Kit, story } from "../stories/harness.ts"
import { type RunFilter, RunList, type RunListRow, type RunSince } from "./Runs.ts"

const meta: Meta = { title: "Workflow/Runs" }
export default meta

const now = Date.UTC(2026, 10, 3, 14, 30, 0)
const minutes = (n: number) => now - n * 60_000

const sample = (kit: Kit): ReadonlyArray<RunListRow<ReturnType<Kit["log"]>>> => [
  {
    id: "eeb41d2bc3e9888838f1f109f5fc109b",
    workflow: "Change",
    status: "waiting",
    live: true,
    trigger: "slack",
    startedAt: minutes(4),
    took: "4m 2s",
    tookMs: 242_000,
    steps: 7,
    restarts: 0,
    spend: "$0.0331",
    now: "waiting: round 1: for review on #7, or a reminder in 1d",
    onOpen: kit.log("open Change")
  },
  {
    id: "7838e59a5568f1632a5d39830b72414b",
    workflow: "Triage",
    status: "done",
    live: false,
    trigger: "jira",
    startedAt: minutes(18),
    took: "36s",
    tookMs: 36_000,
    steps: 8,
    restarts: 1,
    spend: "$0.0211",
    now: "labels: bug, pricing, reproduced, fix-ready",
    onOpen: kit.log("open Triage")
  },
  {
    id: "5dbca5198a554bf3f4a27d65b71882e9",
    workflow: "Label",
    status: "done",
    live: false,
    trigger: "github",
    startedAt: minutes(22),
    took: "12.7s",
    tookMs: 12_700,
    steps: 7,
    restarts: 0,
    spend: "$0.0063",
    now: "The change addresses floating-point price calculations by using integer cents",
    onOpen: kit.log("open Label")
  },
  {
    id: "2a47fa2babd9f0e8c1a3d4b5e6f70812",
    workflow: "Inspect",
    status: "running",
    live: true,
    trigger: "cli",
    startedAt: minutes(25),
    took: "11.5s",
    tookMs: 11_500,
    steps: 1,
    restarts: 0,
    spend: null,
    now: "started: triggered by cli",
    onOpen: kit.log("open Inspect")
  },
  {
    id: "43fceb151da2c0ffee000000000000aa",
    workflow: "Triage",
    status: "failed",
    live: false,
    trigger: "jira",
    startedAt: minutes(60 * 20),
    took: "4.0s",
    tookMs: 4_000,
    steps: 3,
    restarts: 1,
    spend: null,
    now: "agent failed: could not rename tether-pool-0",
    onOpen: kit.log("open failed Triage")
  },
  {
    id: "5fb763fa2a1bab9a75dc5aa762c5f105",
    workflow: "Review",
    status: "done",
    live: false,
    trigger: "review",
    startedAt: minutes(60 * 30),
    took: "1d 9h",
    tookMs: 120_000_000,
    steps: 13,
    restarts: 1,
    spend: "$0.0020",
    now: "nobody reviewed it",
    onOpen: kit.log("open Review")
  }
]

const filters: ReadonlyArray<RunFilter> = ["all", "running", "waiting", "done", "failed"]
const sinces: ReadonlyArray<RunSince> = ["all time", "today", "last hour"]

const list = (kit: Kit, loading = false) => {
  const filter = filters.find((value) => value === kit.value("filter", "all")) ?? "all"
  const since = sinces.find((value) => value === kit.value("since", "all time")) ?? "all time"
  const rows = sample(kit).filter((row) => filter === "all" || row.status === filter)
  return RunList(kit.h, {
    total: 6,
    counts: { all: 6, running: 1, waiting: 1, done: 3, failed: 1 },
    filter,
    onFilter: (value) => kit.set("filter", value),
    since,
    onSince: (value) => kit.set("since", value),
    workflows: ["all", "Change", "Triage", "Label", "Inspect", "Review"],
    workflow: kit.value("workflow", "all"),
    onWorkflow: (value) => kit.set("workflow", value),
    query: kit.value("query", ""),
    onQuery: (value) => kit.set("query", value),
    rows: loading ? [] : rows,
    now,
    loading
  })
}

export const AllRuns: StoryObj = { render: story((kit) => list(kit)) }

export const FailedOnly: StoryObj = { render: story((kit) => list(kit), { filter: "failed" }) }

export const Connecting: StoryObj = { render: story((kit) => list(kit, true)) }
