import { describe, it } from "@effect/vitest"
import { click, expect, given, role, scene, Subscription, text } from "foldkit/scene"
import { Message } from "../app/messages.ts"
import { update } from "../app/update.ts"
import { view } from "../app/view.ts"
import { missingRunPage, runPage } from "../sample/pages.ts"
import { crashed, failed, waiting } from "../sample/sample.fixtures.ts"

const app = { update, view }

const later = {
  ...waiting,
  events: [...waiting.events, { at: waiting.run.startedAt + 1, kind: "message", detail: "a message while paused" }]
}

describe("run page", () => {
  it("heads the run with its status, facts, input and result", () =>
    scene(
      app,
      given(runPage(failed)),
      expect(role("heading", { name: failed.run.workflow })).toExist(),
      expect(text("survived 1 restart")).toExist(),
      expect(text("Model spend")).toExist(),
      expect(text("Input")).toExist()
    ))

  it("opens a lane to show its attempts, and closes it again", () =>
    scene(
      app,
      given(runPage(failed)),
      click(role("button", { name: /^open box:/ })),
      expect(role("region", { name: "open box details" })).toExist(),
      expect(role("list", { name: "Attempts of open box" })).toContainText("waited 300ms before #2"),
      expect(role("list", { name: "Attempts of open box" })).toContainText("SandboxError"),
      click(role("button", { name: /^open box:/ })),
      expect(role("region", { name: "open box details" })).toBeAbsent()
    ))

  it("an agent lane also shows its conversation", () =>
    scene(
      app,
      given(runPage(crashed)),
      click(role("button", { name: /^agent:/ })),
      expect(role("list", { name: "Transcript" })).toExist(),
      expect(role("list", { name: "Attempts of agent" })).toExist()
    ))

  it("lists the lanes newest first on request", () =>
    scene(
      app,
      given(runPage(crashed)),
      click(role("button", { name: "↑ Oldest first" })),
      expect(role("button", { name: "↓ Newest first" })).toExist()
    ))

  it("numbers every event, opens one, and switches to the step and JSON views", () =>
    scene(
      app,
      given(runPage(failed)),
      expect(role("table", { name: "Events" })).toContainText("attempt failed"),
      click(role("button", { name: "Event 1" })),
      expect(text("Event 1: started")).toExist(),
      click(role("button", { name: "Newest first" })),
      expect(role("button", { name: "Oldest first" })).toExist(),
      click(role("tab", { name: /^By step/ })),
      expect(role("table", { name: "Steps" })).toContainText("open box"),
      click(role("tab", { name: "JSON" })),
      expect(text("Journal")).toExist()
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

  it("a live run can be paused, holding what it shows until it is resumed", () =>
    scene(
      app,
      given(runPage(waiting)),
      click(role("button", { name: "● Live updates" })),
      Subscription.emit(Message.GotRun({ detail: later })),
      expect(text("a message while paused")).toBeAbsent(),
      click(role("button", { name: "Paused · resume" })),
      Subscription.emit(Message.GotRun({ detail: later })),
      expect(text("a message while paused")).toExist()
    ))

  it("a finished run has nothing to pause", () =>
    scene(app, given(runPage(crashed)), expect(role("button", { name: /Live updates/ })).toBeAbsent()))

  it("a run the server does not know says so", () =>
    scene(app, given(missingRunPage), expect(text("No such run.")).toExist()))
})
