import type { Meta, StoryObj } from "@storybook/html-vite"
import { now, pendingNow, pendingRetry, review, saga, sagaRange } from "../stories/fixtures.ts"
import { type Kit, story } from "../stories/harness.ts"
import type { Group } from "./model.ts"
import { type Boot, type Range, Timeline } from "./Timeline.ts"

const meta: Meta = { title: "Workflow/Timeline" }
export default meta

const interactive = (
  kit: Kit,
  groups: ReadonlyArray<Group>,
  range: Range,
  at: number,
  boots: ReadonlyArray<Boot> = []
) => {
  const selected = kit.value("selected", "")
  return Timeline(kit.h, {
    groups,
    range,
    now: at,
    boots,
    selected: selected === "" ? null : selected,
    newestFirst: kit.value("order", "oldest") === "newest",
    onSelect: (id) => kit.set("selected", selected === id ? "" : id),
    onToggleOrder: kit.set("order", kit.value("order", "oldest") === "newest" ? "oldest" : "newest"),
    onCopy: () => kit.log("copied")
  })
}

export const ReviewRun: StoryObj = {
  render: story((kit) => interactive(kit, review.groups, { start: review.startedAt, end: now }, now, review.boots), {
    selected: "open-pr"
  })
}

export const SagaThatFailed: StoryObj = {
  render: story((kit) => interactive(kit, saga, sagaRange, sagaRange.end), { selected: "undo-hotel" })
}

export const StillRetrying: StoryObj = {
  render: story(
    (kit) => interactive(kit, [pendingRetry], { start: pendingRetry.start, end: pendingNow + 8000 }, pendingNow),
    {
      selected: "charge"
    }
  )
}

const crashGroups = review.groups.slice(4, 8)

export const CrashAndResume: StoryObj = {
  render: story(
    (kit) =>
      interactive(
        kit,
        crashGroups,
        { start: crashGroups.at(0)?.start ?? review.startedAt, end: crashGroups.at(-1)?.end ?? now },
        now,
        review.boots
      ),
    { selected: "agent" }
  )
}
