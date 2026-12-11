import type { Update } from "foldkit"
import { CopyText, PushRunUrl, runHash } from "./commands.ts"
import { Message } from "./messages.ts"
import { type Model, type Route, routeOf, runIdOf } from "./model.ts"

export type Return = Update.Return<Model, Message>

const just = (model: Model): Return => ({ model, commands: [] })

const isSameRun = (route: Route, current: Route): boolean => {
  const id = runIdOf(route)

  return id !== null && id === runIdOf(current)
}

const navigated = (model: Model, hash: string): Return => {
  const route = routeOf(hash)

  return just({
    ...model,
    route,
    ...(isSameRun(route, model.route)
      ? {}
      : {
          detail: null,
          loaded: false,
          paused: false,
          tab: "timeline" as const,
          expanded: [],
          selected: null,
          openEvent: null
        })
  })
}

export const update = (model: Model, message: Message): Return =>
  Message.match<Return>(message, {
    Navigated: (navigation) => navigated(model, navigation.hash),
    Opened: (opened) => ({
      model: navigated(model, runHash(opened.id)).model,
      commands: [PushRunUrl({ id: opened.id })]
    }),
    CompletedPushRunUrl: () => just(model),
    Typed: (typed) => just({ ...model, typed: typed.text }),
    Searched: (searched) => just({ ...model, query: searched.query }),
    Filtered: (filtered) => just({ ...model, filter: filtered.filter }),
    PickedWorkflow: (picked) => just({ ...model, workflow: picked.workflow }),
    PickedSince: (picked) => just({ ...model, since: picked.since }),
    GotRuns: (got) => just({ ...model, runs: got.runs }),
    GotRun: (got) =>
      model.paused && model.loaded ? just(model) : just({ ...model, detail: got.detail, loaded: true }),
    TogglePaused: () => just({ ...model, paused: !model.paused }),
    PickedTab: (picked) => just({ ...model, tab: picked.tab }),
    ToggledIdle: () => just({ ...model, hideIdle: !model.hideIdle }),
    ToggledOrder: () => just({ ...model, newestFirst: !model.newestFirst }),
    PickedKind: (picked) => just({ ...model, eventKind: picked.kind }),
    Ticked: (ticked) => (model.paused ? just(model) : just({ ...model, now: ticked.now })),
    ToggledGroup: (toggled) =>
      just({
        ...model,
        expanded: model.expanded.includes(toggled.id)
          ? model.expanded.filter((id) => id !== toggled.id)
          : [...model.expanded, toggled.id]
      }),
    SelectedGroup: (selected) => just({ ...model, selected: model.selected === selected.id ? null : selected.id }),
    PickedHistoryView: (picked) => just({ ...model, historyView: picked.view }),
    OpenedEvent: (opened) => just({ ...model, openEvent: model.openEvent === opened.n ? null : opened.n }),
    ToggledLaneOrder: () => just({ ...model, lanesNewestFirst: !model.lanesNewestFirst }),
    CopiedText: (copied) => ({ model, commands: [CopyText({ text: copied.text })] }),
    CompletedCopyText: () => just(model)
  })
