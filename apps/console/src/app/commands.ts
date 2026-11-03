import { Effect, Schema } from "effect"
import * as Command from "foldkit/command"
import * as Navigation from "foldkit/navigation"
import { Message } from "./messages.ts"

export const runHash = (id: string): string => `#/runs/${id}`

export const PushRunUrl = Command.define("PushRunUrl", {
  args: { id: Schema.String },
  messages: [Message.CompletedPushRunUrl],
  execute: ({ id }) => Navigation.pushUrl(runHash(id)).pipe(Effect.as(Message.CompletedPushRunUrl()))
})

export const CopyText = Command.define("CopyText", {
  args: { text: Schema.String },
  messages: [Message.CompletedCopyText],
  execute: ({ text }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.ignore,
      Effect.as(Message.CompletedCopyText())
    )
})
