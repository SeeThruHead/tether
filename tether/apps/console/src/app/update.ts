import type { Update } from "foldkit"
import { CopyText, PushRunUrl, runHash } from "./commands.ts"
import type { Message } from "./messages.ts"
import { type Model, routeOf } from "./model.ts"

export type Return = Update.Return<Model, Message>

const just = (model: Model): Return => ({ model, commands: [] })

const navigated = (model: Model, hash: string): Return => {
  const route = routeOf(hash)
  const sameRun = route._tag === "Run" && model.route._tag === "Run" && route.id === model.route.id
  return just({
    ...model,
    route,
    ...(sameRun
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

export const update = (model: Model, message: Message): Return => {
  switch (message._tag) {
    case "Navigated":
      return navigated(model, message.hash)
    case "Opened":
      return { model: navigated(model, runHash(message.id)).model, commands: [PushRunUrl({ id: message.id })] }
    case "CompletedPushRunUrl":
      return just(model)
    case "Typed":
      return just({ ...model, typed: message.text })
    case "Searched":
      return just({ ...model, query: message.query })
    case "Filtered":
      return just({ ...model, filter: message.filter })
    case "PickedWorkflow":
      return just({ ...model, workflow: message.workflow })
    case "PickedSince":
      return just({ ...model, since: message.since })
    case "GotRuns":
      return just({ ...model, runs: message.runs })
    case "GotRun":
      return model.paused && model.loaded ? just(model) : just({ ...model, detail: message.detail, loaded: true })
    case "TogglePaused":
      return just({ ...model, paused: !model.paused })
    case "PickedTab":
      return just({ ...model, tab: message.tab })
    case "ToggledIdle":
      return just({ ...model, hideIdle: !model.hideIdle })
    case "ToggledOrder":
      return just({ ...model, newestFirst: !model.newestFirst })
    case "PickedKind":
      return just({ ...model, eventKind: message.kind })
    case "Ticked":
      return model.paused ? just(model) : just({ ...model, now: message.now })
    case "ToggledGroup":
      return just({
        ...model,
        expanded: model.expanded.includes(message.id)
          ? model.expanded.filter((id) => id !== message.id)
          : [...model.expanded, message.id]
      })
    case "SelectedGroup":
      return just({ ...model, selected: model.selected === message.id ? null : message.id })
    case "PickedHistoryView":
      return just({ ...model, historyView: message.view })
    case "OpenedEvent":
      return just({ ...model, openEvent: model.openEvent === message.n ? null : message.n })
    case "ToggledLaneOrder":
      return just({ ...model, lanesNewestFirst: !model.lanesNewestFirst })
    case "CopiedText":
      return { model, commands: [CopyText({ text: message.text })] }
    case "CompletedCopyText":
      return just(model)
  }
}
