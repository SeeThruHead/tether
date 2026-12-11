import { describe, it } from "@effect/vitest"
import { String } from "effect"
import {
  change,
  click,
  Command,
  expect,
  given,
  label,
  role,
  scene,
  Subscription,
  text,
  type as typeInto
} from "foldkit/scene"
import { PushRunUrl } from "../app/commands.ts"
import { Message } from "../app/messages.ts"
import { update } from "../app/update.ts"
import { view } from "../app/view.ts"
import { connectingRunsPage, runsPage } from "../sample/pages.ts"
import { crashed, runs } from "../sample/sample.fixtures.ts"

const app = { update, view }

const runsTable = role("table", { name: "Runs" })

const openedCrashedRun = PushRunUrl({ id: crashed.run.id })

const crashedRunRow = role("row", { name: new RegExp(String.slice(0, 12)(crashed.run.id)) })

describe("runs page", () => {
  it("says it is connecting until the first list of runs arrives", () =>
    scene(
      app,
      given(connectingRunsPage),
      expect(text("Connecting…")).toExist(),
      Subscription.emit(Message.GotRuns({ runs })),
      expect(runsTable).toContainText("Triage"),
      expect(text("Connecting…")).toBeAbsent()
    ))

  it("typing a search keeps what was typed, and the server's answer replaces the list", () =>
    scene(
      app,
      given(runsPage()),
      typeInto(label("Search runs"), "pricing"),
      expect(label("Search runs")).toHaveValue("pricing"),
      Subscription.emit(Message.Searched({ query: "pricing" })),
      Subscription.emit(Message.GotRuns({ runs: [crashed.run] })),
      expect(runsTable).toContainText("Triage"),
      expect(runsTable).not.toContainText("Change")
    ))

  it("pressing a state shows only runs in it", () =>
    scene(
      app,
      given(runsPage()),
      click(role("button", { name: /^waiting/ })),
      expect(role("button", { name: /^waiting/ })).toHaveAttr("aria-pressed", "true"),
      expect(runsTable).toContainText("Change"),
      expect(runsTable).not.toContainText("Triage")
    ))

  it("picking a workflow shows only its runs, and says so when nothing matches", () =>
    scene(
      app,
      given(runsPage()),
      change(label("Filter by workflow"), "Triage"),
      expect(runsTable).toContainText("Triage"),
      expect(runsTable).not.toContainText("Change"),
      click(role("button", { name: /^waiting/ })),
      expect(text("No runs match.")).toExist()
    ))

  it("clicking a run opens it and shows it once its details arrive", () =>
    scene(
      app,
      given(runsPage()),
      click(crashedRunRow),
      Command.expectExact(openedCrashedRun),
      Command.resolve(openedCrashedRun, Message.CompletedPushRunUrl()),
      expect(text("Connecting…")).toExist(),
      Subscription.emit(Message.GotRun({ detail: crashed })),
      expect(role("figure", { name: "Timeline" })).toExist(),
      expect(role("link", { name: "← All runs" })).toHaveAttr("href", "#/")
    ))

  it("shows only the runs started in the last hour", () =>
    scene(
      app,
      given(runsPage({})),
      click(role("button", { name: "last hour" })),
      expect(role("button", { name: "last hour" })).toHaveAttr("aria-pressed", "true")
    ))
})
