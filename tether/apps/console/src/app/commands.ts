import { Effect, Schema } from "effect"
import * as Command from "foldkit/command"
import * as Navigation from "foldkit/navigation"
import { Message } from "./messages.ts"

class ClipboardRefused extends Schema.TaggedError<ClipboardRefused, { readonly brand: unique symbol }>()(
  "ClipboardRefused",
  { cause: Schema.Defect() }
) {}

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
    Effect.tryPromise({
      try: () => navigator.clipboard.writeText(text),
      catch: (cause) => new ClipboardRefused({ cause })
    }).pipe(Effect.ignore, Effect.as(Message.CompletedCopyText()))
})
