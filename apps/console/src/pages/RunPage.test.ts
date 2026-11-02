import { describe, it } from "@effect/vitest"
import { change, click, expect, given, label, role, scene, Subscription, text } from "foldkit/scene"
import { Message } from "../app/messages.ts"
import { update } from "../app/update.ts"
import { view } from "../app/view.ts"
import { missingRunPage, runPage, waitingOneStepOn } from "../sample/pages.ts"
import { crashed, failed, waiting } from "../sample/sample.ts"

const app = { update, view }

const tab = (name: string) => role("tab", { name: new RegExp(`^${name}`) })

describe("run page", () => {
  it("each tab shows its own view of the run", () =>
    scene(
      app,
      given(runPage(crashed)),
      expect(role("figure", { name: "Run timeline" })).toExist(),
      click(tab("History")),
      expect(tab("History")).toHaveAttr("aria-selected", "true"),
      expect(role("table", { name: "Run history" })).toExist(),
      expect(role("figure", { name: "Run timeline" })).toBeAbsent()
    ))

  it("a command that failed but the run carried past says so, in its steps and its history", () =>
    scene(
      app,
      given(runPage(failed, "steps")),
      expect(role("list")).toContainText("failed, run carried on"),
      click(tab("History")),
      expect(role("table", { name: "Run history" })).toContainText("step failed, carried on")
    ))

  it("a step shows every attempt: why it started, how it ended, and how long the engine waited between", () =>
    scene(
      app,
      given(runPage(failed, "steps")),
      expect(role("list", { name: "Attempts of open box" })).toContainText("waited 300 ms before #2"),
      expect(role("list", { name: "Attempts of open box" })).toContainText("SandboxError (failure)"),
      expect(role("list", { name: "Attempts of agent" })).toContainText("after a restart"),
      expect(role("list", { name: "Attempts of agent" })).toContainText("never finished")
    ))

  it("a live run cut off by a restart says so above its views", () =>
    scene(
      app,
      given(
        runPage({
          ...waiting,
          attempts: [
            {
              step: "agent 3",
              n: 1,
              reason: "first",
              input: null,
              startedAt: waiting.run.startedAt,
              endedAt: null,
              boot: "40582aa1",
              status: "interrupted",
              output: null,
              failure: { tag: "Interrupted", message: "stopped", kind: "interrupt", detail: null, stack: null }
            }
          ]
        })
      ),
      expect(role("status")).toContainText("A server restart cut off agent 3")
    ))

  it("the history narrows to one kind of event", () =>
    scene(
      app,
      given(runPage(crashed, "history")),
      change(label("Filter by kind"), "resumed"),
      expect(role("table", { name: "Run history" })).toContainText("resumed"),
      expect(role("table", { name: "Run history" })).not.toContainText("started")
    ))

  it("the timeline can show idle time and run oldest first", () =>
    scene(
      app,
      given(runPage(crashed)),
      click(role("button", { name: "Idle time hidden" })),
      expect(role("button", { name: "Idle time shown" })).toHaveAttr("aria-pressed", "false"),
      click(role("button", { name: "↓ Descending" })),
      expect(role("button", { name: "↑ Ascending" })).toExist()
    ))

  it("a group of steps opens to show them and closes again", () =>
    scene(
      app,
      given(runPage(crashed)),
      click(role("button", { name: /^Open \d+ steps$/ })),
      expect(role("button", { name: /^Close \d+ steps$/ })).toHaveAttr("aria-expanded", "true"),
      click(role("button", { name: /^Close \d+ steps$/ })),
      expect(role("button", { name: /^Close \d+ steps$/ })).toBeAbsent()
    ))

  it("a live run can be paused, holding its steps until it is resumed", () =>
    scene(
      app,
      given(runPage(waiting)),
      click(role("button", { name: "● Live updates" })),
      Subscription.emit(Message.GotRun({ detail: waitingOneStepOn })),
      expect(text(String(waiting.run.steps), { exact: true })).toExist(),
      click(role("button", { name: "Paused · resume" })),
      Subscription.emit(Message.GotRun({ detail: waitingOneStepOn })),
      expect(text(String(waitingOneStepOn.run.steps), { exact: true })).toExist()
    ))

  it("a finished run has nothing to pause", () =>
    scene(app, given(runPage(crashed)), expect(role("button", { name: /Live updates/ })).toBeAbsent()))

  it("a run the server does not know says so", () =>
    scene(app, given(missingRunPage), expect(text("No such run.")).toExist()))
})
