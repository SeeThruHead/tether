import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Array, Effect, FileSystem, Option } from "effect"
import { eventsOf } from "./Claude.ts"
import { Action, finish, initial, type Open, SpanKey, step } from "./Trace.ts"

const empty: { readonly open: Open; readonly actions: ReadonlyArray<Action> } = { open: initial, actions: [] }

const fold = (events: ReturnType<typeof eventsOf>) =>
  Array.reduce(events, empty, (state, event) => {
    const stepped = step(state.open, event)

    return { open: stepped.open, actions: [...state.actions, ...stepped.actions] }
  })

const describeAction = (action: Action) =>
  Action.$is("start")(action)
    ? `start ${action.name}${Option.match(action.parent, { onNone: () => "", onSome: (parent) => ` under ${parent}` })}`
    : `end ${action.key}${action.attributes["tool.failed"] === true ? " failed" : ""}`

describe("Claude Code spans", () => {
  it.effect("opens a span per model turn and one per tool call under it, closed by its result", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const tools = yield* fs.readFileString(`${import.meta.dirname}/fixtures/tools.jsonl`)
      const { open, actions } = fold(eventsOf(tools))

      expect(actions.map(describeAction)).toEqual([
        "start claude.turn",
        "start claude.tool Read under turn:msg_011Ch4FsFnr1wtMEPnBUME1k",
        "end tool:toolu_01NRmjebFJUXy3gRPTJtzPwU",
        "start claude.tool Bash under turn:msg_011Ch4FsFnr1wtMEPnBUME1k",
        "end tool:toolu_01KC29gihgrhSP9X7J5Si6t7 failed",
        "end turn:msg_011Ch4FsFnr1wtMEPnBUME1k",
        "start claude.turn",
        "end turn:msg_011Ch4FsNn39yR4iWuUe15PY"
      ])
      expect(open).toEqual(initial)
    }).pipe(Effect.provide(BunServices.layer))
  )

  it("closes what a stream left open, marked unfinished", () => {
    const open: Open = { turn: Option.some(SpanKey.make("turn:m")), tools: [SpanKey.make("tool:t")] }

    expect(finish(open)).toEqual([
      { _tag: "end", key: "tool:t", attributes: { "claude.unfinished": true } },
      { _tag: "end", key: "turn:m", attributes: { "claude.unfinished": true } }
    ])
    expect(finish(initial)).toEqual([])
  })
})
