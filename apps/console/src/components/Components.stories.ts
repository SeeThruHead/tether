import type { Meta, StoryObj } from "@storybook/html-vite"
import { gallery, press } from "../stories/mount.ts"
import { Button, LinkButton } from "./controls/Button.ts"
import { Chip } from "./controls/Chip.ts"
import { SearchField } from "./controls/SearchField.ts"
import { Select } from "./controls/Select.ts"
import { CodeBlock } from "./data/CodeBlock.ts"
import { EmptyState } from "./data/EmptyState.ts"
import { Badge, LiveDot, Mono, Muted, StatusPill } from "./data/Labels.ts"
import { StepList } from "./data/StepList.ts"
import { Table } from "./data/Table.ts"
import { Gantt } from "./data/Gantt.ts"
import { layout } from "../inspector/layout.ts"
import { fromRun } from "../inspector/tether.ts"
import { crashed } from "../sample/sample.ts"
import { Transcript } from "./data/Transcript.ts"
import { Card } from "./layout/Card.ts"
import { Columns } from "./layout/Columns.ts"
import { Disclosure } from "./layout/Disclosure.ts"
import { FieldGrid } from "./layout/FieldGrid.ts"
import { PageHeader } from "./layout/PageHeader.ts"
import { Section } from "./layout/Section.ts"
import { Shell } from "./layout/Shell.ts"
import { Stack } from "./layout/Stack.ts"
import { Tabs } from "./layout/Tabs.ts"

const meta: Meta = { title: "Design system", parameters: { layout: "fullscreen" } }

export default meta

export const Labels: StoryObj = {
  render: () =>
    gallery((h) =>
      Stack(h, {
        gap: 16,
        children: [
          Stack(h, {
            direction: "row",
            children: [
              StatusPill(h, { state: "running" }),
              StatusPill(h, { state: "waiting" }),
              StatusPill(h, { state: "done" }),
              StatusPill(h, { state: "failed" })
            ]
          }),
          Stack(h, {
            direction: "row",
            children: [
              Badge(h, { text: "$0.0159" }),
              Badge(h, { text: "resumed 2×", tone: "alarm" }),
              Badge(h, { text: "ran 2× (interrupted)", tone: "alarm" })
            ]
          }),
          Stack(h, {
            direction: "row",
            children: [
              LiveDot(h, { paused: false }),
              Muted(h, { children: ["live"] }),
              LiveDot(h, { paused: true }),
              Muted(h, { children: ["paused"] })
            ]
          }),
          Mono(h, { text: "fb3e5d3d5a36e78f92737d62814c0450" })
        ]
      })
    )
}

export const Controls: StoryObj = {
  render: () =>
    gallery((h) =>
      Stack(h, {
        gap: 16,
        children: [
          Stack(h, {
            direction: "row",
            children: [
              Button(h, { label: "Pause live", onPress: press("pause") }),
              Button(h, { label: "Newest first", onPress: press("sort"), tone: "quiet" }),
              LinkButton(h, { label: "Download JSON", href: "#" })
            ]
          }),
          Stack(h, {
            direction: "row",
            gap: 8,
            children: [
              Chip(h, { label: "all", count: 42, pressed: true, onPress: press("all") }),
              Chip(h, { label: "running", count: 3, pressed: false, onPress: press("running") }),
              Chip(h, { label: "Idle time hidden", pressed: true, onPress: press("idle") })
            ]
          }),
          SearchField(h, {
            label: "Search runs",
            value: "proration",
            placeholder: "Search runs, steps, transcripts…",
            onInput: (value) => press(value)
          }),
          Select(h, {
            label: "Workflow",
            value: "Thread",
            options: [
              { value: "all", label: "all workflows" },
              { value: "Thread", label: "Thread" },
              { value: "Change", label: "Change" }
            ],
            onChange: (value) => press(value)
          })
        ]
      })
    )
}

export const Layout: StoryObj = {
  render: () =>
    gallery((h) =>
      Stack(h, {
        gap: 18,
        children: [
          PageHeader(h, {
            title: ["Change", StatusPill(h, { state: "waiting" }), Badge(h, { text: "resumed 1×", tone: "alarm" })],
            meta: ["fb3e5d3d5a36e78f92737d62814c0450"],
            actions: [Chip(h, { label: "Live", pressed: true, onPress: press("live") })]
          }),
          FieldGrid(h, {
            fields: [
              { label: "Started", value: "2026-11-01 09:46:11" },
              { label: "Duration", value: "44m 2s" },
              { label: "Trigger", value: "slack" },
              { label: "Model spend", value: "$0.0555" }
            ]
          }),
          Tabs(h, {
            label: "Run views",
            tabs: [
              { label: "Timeline", selected: true, onSelect: press("timeline") },
              { label: "Steps", count: 10, selected: false, onSelect: press("steps") },
              { label: "History", selected: false, onSelect: press("history") }
            ]
          }),
          Columns(h, {
            children: [
              Card(h, { children: [Muted(h, { children: ["Left column"] })] }),
              Card(h, { children: [Muted(h, { children: ["Right column"] })] })
            ]
          }),
          Section(h, {
            title: "Section",
            actions: [Button(h, { label: "Action", onPress: press("a"), tone: "quiet" })],
            children: [Card(h, { children: [Muted(h, { children: ["Card content"] })] })]
          }),
          Disclosure(h, {
            summary: ["Input"],
            open: true,
            children: [CodeBlock(h, { text: '{\n  "repo": "sth/acme-billing"\n}' })]
          }),
          CodeBlock(h, { text: "agent failed: model_not_found", tone: "error" }),
          EmptyState(h, { text: "No runs match." })
        ]
      })
    )
}

export const ShellFrame: StoryObj = {
  name: "Shell",
  render: () =>
    gallery((h) =>
      Shell(h, {
        links: [
          { label: "Runs", href: "#/", current: true },
          { label: "Fake world", href: "#", external: true },
          { label: "Grafana", href: "#", external: true }
        ],
        children: [Muted(h, { children: ["Page content goes here."] })]
      })
    )
}

export const DataTable: StoryObj = {
  name: "Table",
  render: () =>
    gallery((h) =>
      Card(h, {
        flush: true,
        children: [
          Table(h, {
            label: "Runs",
            columns: [
              { label: "State" },
              { label: "Workflow" },
              { label: "Took", align: "number" },
              { label: "Now / result", align: "clip" }
            ],
            rows: [
              {
                key: "1",
                cells: [StatusPill(h, { state: "waiting" }), "Change", "44m 2s", "waiting: round 2: for review on #2"],
                onOpen: press("1")
              },
              {
                key: "2",
                cells: [
                  StatusPill(h, { state: "done" }),
                  "Triage",
                  "34.2 s",
                  "labels: bug, pricing, reproduced, fix-ready"
                ],
                onOpen: press("2")
              },
              {
                key: "3",
                cells: [
                  StatusPill(h, { state: "failed" }),
                  "Triage",
                  "4.0 s",
                  "agent failed: could not rename tether-pool-0"
                ],
                onOpen: press("3"),
                tint: "#FDECEC"
              }
            ]
          })
        ]
      })
    )
}

export const Steps: StoryObj = {
  render: () =>
    gallery((h) =>
      StepList(h, {
        steps: [
          {
            key: "a",
            name: "open box",
            status: "done",
            detail: "taken warm from the pool",
            took: "250 ms",
            badges: [],
            body: []
          },
          {
            key: "b",
            name: "agent",
            status: "done",
            detail: "7 turns, 10 tool calls",
            took: "30.1 s",
            badges: [Badge(h, { text: "ran 2× (interrupted)", tone: "alarm" }), Badge(h, { text: "$0.0159" })],
            body: [CodeBlock(h, { text: "13 pass\n0 fail" })]
          },
          { key: "c", name: "agent 3", status: "running", detail: "running", took: "14.0 s", badges: [], body: [] },
          {
            key: "d",
            name: "clone",
            status: "failed",
            detail: "exit 128: repository not found",
            took: "1.2 s",
            badges: [],
            body: []
          }
        ]
      })
    )
}

export const AgentTranscript: StoryObj = {
  name: "Transcript",
  render: () =>
    gallery((h) =>
      Transcript(h, {
        turns: [
          { role: "user", text: "How many tests are there and do they pass?", tool: "", failed: false },
          { role: "tool call", text: '{\n  "command": "cd /work/repo && bun test"\n}', tool: "bash", failed: false },
          { role: "tool result", text: "1 fail: expected 4250, got 3967", tool: "bash", failed: true },
          { role: "assistant", text: "There are 13 tests; one fails on February proration.", tool: "", failed: false }
        ]
      })
    )
}

export const GanttView: StoryObj = {
  name: "Gantt",
  render: () =>
    gallery((h) =>
      Gantt(
        h,
        layout(fromRun(crashed), {
          now: crashed.run.endedAt ?? crashed.run.startedAt,
          hideIdle: true,
          newestFirst: true,
          expanded: ["step agent"],
          selected: null,
          onSelect: (id) => press(`select ${id}`),
          onToggle: (id) => press(`toggle ${id}`),
          detail: () => []
        })
      )
    )
}
