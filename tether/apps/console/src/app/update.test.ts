import { describe, expect, it } from "@effect/vitest"
import { Command, given, message, model, story } from "foldkit/story"
import { connectingRunsPage, openingRunPage, runPage, runsPage, waitingOneStepOn } from "../sample/pages.ts"
import { crashed, now, runs, waiting } from "../sample/sample.fixtures.ts"
import { CopyText, PushRunUrl } from "./commands.ts"
import { Message } from "./messages.ts"
import type { Model } from "./model.ts"
import { update } from "./update.ts"

const crashedId = crashed.run.id

const openedCrashedRun = PushRunUrl({ id: crashedId })

describe("console update", () => {
  it("opening a run from the list shows that run and puts it in the address bar", () =>
    story(
      update,
      given(runsPage({ filter: "done" })),
      message(Message.Opened({ id: crashedId })),
      Command.expectExact(openedCrashedRun),
      Command.resolve(openedCrashedRun, Message.CompletedPushRunUrl()),
      model((page: Model) => {
        expect(page.route).toEqual({ _tag: "Run", id: crashedId })
        expect(page.loaded).toBe(false)
        expect(page.filter).toBe("done")
      }),
      Command.expectNone()
    ))

  it("a run's details fill its page when they arrive", () =>
    story(
      update,
      given(openingRunPage(crashed)),
      message(Message.GotRun({ detail: crashed })),
      model((page: Model) => {
        expect(page.loaded).toBe(true)
        expect(page.detail).toEqual(crashed)
      }),
      Command.expectNone()
    ))

  it("a run the server does not know is loaded as missing", () =>
    story(
      update,
      given(openingRunPage(crashed)),
      message(Message.GotRun({ detail: null })),
      model((page: Model) => {
        expect(page.loaded).toBe(true)
        expect(page.detail).toBeNull()
      }),
      Command.expectNone()
    ))

  it("going back to the list forgets how the run was shown", () =>
    story(
      update,
      given(runPage(crashed, "steps", { expanded: ["step agent"], selected: "step agent", paused: true })),
      message(Message.Navigated({ hash: "#/" })),
      model((page: Model) => {
        expect(page.route).toEqual({ _tag: "Runs" })
        expect([page.detail, page.loaded, page.paused, page.tab]).toEqual([null, false, false, "timeline"])
        expect([page.expanded, page.selected]).toEqual([[], null])
      }),
      Command.expectNone()
    ))

  it("a link to the run already open keeps how it is shown", () =>
    story(
      update,
      given(runPage(crashed, "history", { expanded: ["step agent"] })),
      message(Message.Navigated({ hash: `#/runs/${crashedId}` })),
      model((page: Model) => {
        expect(page.detail).toEqual(crashed)
        expect([page.tab, page.expanded]).toEqual(["history", ["step agent"]])
      }),
      Command.expectNone()
    ))

  it("a link to another run starts that run's page fresh", () =>
    story(
      update,
      given(runPage(crashed, "history", { expanded: ["step agent"] })),
      message(Message.Navigated({ hash: `#/runs/${waiting.run.id}` })),
      model((page: Model) => {
        expect(page.route).toEqual({ _tag: "Run", id: waiting.run.id })
        expect([page.detail, page.loaded, page.tab, page.expanded]).toEqual([null, false, "timeline", []])
      }),
      Command.expectNone()
    ))

  it("the search only changes once typing settles", () =>
    story(
      update,
      given(runsPage()),
      message(Message.Typed({ text: "pricing" })),
      model((page: Model) => expect([page.typed, page.query]).toEqual(["pricing", ""])),
      message(Message.Searched({ query: "pricing" })),
      model((page: Model) => expect(page.query).toBe("pricing")),
      Command.expectNone()
    ))

  it("the list narrows by state and by workflow", () =>
    story(
      update,
      given(runsPage()),
      message(Message.Filtered({ filter: "running" })),
      message(Message.PickedWorkflow({ workflow: "Triage" })),
      model((page: Model) => expect([page.filter, page.workflow]).toEqual(["running", "Triage"])),
      Command.expectNone()
    ))

  it("a fresh list of runs replaces the one shown", () =>
    story(
      update,
      given(connectingRunsPage),
      message(Message.GotRuns({ runs })),
      model((page: Model) => expect(page.runs).toEqual(runs)),
      Command.expectNone()
    ))

  it("pausing a live run holds its details and clock until it is resumed", () =>
    story(
      update,
      given(runPage(waiting)),
      message(Message.TogglePaused()),
      message(Message.GotRun({ detail: waitingOneStepOn })),
      message(Message.Ticked({ now: now + 5_000 })),
      model((page: Model) => expect([page.detail, page.now]).toEqual([waiting, now])),
      message(Message.TogglePaused()),
      message(Message.GotRun({ detail: waitingOneStepOn })),
      message(Message.Ticked({ now: now + 6_000 })),
      model((page: Model) => expect([page.detail, page.now]).toEqual([waitingOneStepOn, now + 6_000])),
      Command.expectNone()
    ))

  it("a page paused before its run arrived still shows the run", () =>
    story(
      update,
      given({ ...openingRunPage(waiting), paused: true }),
      message(Message.GotRun({ detail: waiting })),
      model((page: Model) => expect([page.loaded, page.detail]).toEqual([true, waiting])),
      Command.expectNone()
    ))

  it("the run's views are picked by tab, and its history by kind of event", () =>
    story(
      update,
      given(runPage(crashed)),
      message(Message.PickedTab({ tab: "history" })),
      message(Message.PickedKind({ kind: "agent" })),
      model((page: Model) => expect([page.tab, page.eventKind]).toEqual(["history", "agent"])),
      Command.expectNone()
    ))

  it("the timeline can show idle time and run oldest first", () =>
    story(
      update,
      given(runPage(crashed)),
      message(Message.ToggledIdle()),
      message(Message.ToggledOrder()),
      model((page: Model) => expect([page.hideIdle, page.newestFirst]).toEqual([false, false])),
      Command.expectNone()
    ))

  it("a group of steps opens and closes", () =>
    story(
      update,
      given(runPage(crashed, "timeline", { expanded: ["step install"] })),
      message(Message.ToggledGroup({ id: "step agent" })),
      model((page: Model) => expect(page.expanded).toEqual(["step install", "step agent"])),
      message(Message.ToggledGroup({ id: "step agent" })),
      model((page: Model) => expect(page.expanded).toEqual(["step install"])),
      Command.expectNone()
    ))

  it("selecting a step shows its detail, and selecting it again hides it", () =>
    story(
      update,
      given(runPage(crashed)),
      message(Message.SelectedGroup({ id: "step agent" })),
      model((page: Model) => expect(page.selected).toBe("step agent")),
      message(Message.SelectedGroup({ id: "step agent" })),
      model((page: Model) => expect(page.selected).toBeNull()),
      Command.expectNone()
    ))

  it("copying a payload hands its text to the clipboard", () =>
    story(
      update,
      given(runPage(crashed)),
      message(Message.CopiedText({ text: "{}" })),
      Command.expectExact(CopyText({ text: "{}" })),
      Command.resolve(CopyText({ text: "{}" }), Message.CompletedCopyText()),
      Command.expectNone()
    ))

  it("picks the history view, opens and closes an event, and flips the lane order", () =>
    story(
      update,
      given(runPage(crashed)),
      message(Message.PickedHistoryView({ view: "steps" })),
      message(Message.OpenedEvent({ n: 3 })),
      message(Message.ToggledLaneOrder()),
      model((page: Model) => {
        expect(page.historyView).toBe("steps")
        expect(page.openEvent).toBe(3)
        expect(page.lanesNewestFirst).toBe(true)
      }),
      message(Message.OpenedEvent({ n: 3 })),
      model((page: Model) => expect(page.openEvent).toBe(null)),
      Command.expectNone()
    ))

  it("narrows the runs list to a time window", () =>
    story(
      update,
      given(runsPage({})),
      message(Message.PickedSince({ since: "last hour" })),
      model((page: Model) => expect(page.since).toBe("last hour")),
      Command.expectNone()
    ))
})
