import { RunFailed, Step } from "@tether/client"
import { Effect, Option, Schema } from "effect"
import { Workflow } from "effect/workflow"
import { Chat, Place } from "../chat/Chat.ts"
import { boxFor, closeBox, closeOnFailure, inBox, recorded, openBox, run, step, think } from "../Steps.ts"

export const Reply = Workflow.make("Reply", {
  payload: {
    requestId: Schema.String,
    place: Place,
    prompt: Schema.String,
    repo: Schema.optionalKey(Schema.String),
    model: Schema.String
  },
  success: Schema.Struct({ steps: Schema.Array(Step), answer: Schema.String }),
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const instructions = [
  "You are tether, answering a message from chat. You work inside a disposable Linux box at /work and can run commands there.",
  "Look before you answer. Reply in a few short lines of plain chat text, no headings."
].join(" ")

export const ReplyLayer = Reply.toLayer(
  Effect.fn("Reply")(
    function* (input, executionId) {
      const box = boxFor(executionId)
      const opened = yield* openBox(box)

      const cloned = yield* Option.match(Option.fromUndefinedOr(input.repo), {
        onNone: () => Effect.succeedNone,
        onSome: (repo) => Effect.asSome(run(box, "clone", `rm -rf repo && git clone -q ${repo} repo && echo cloned`))
      })

      const answered = yield* think({
        key: executionId,
        access: inBox(box),
        model: input.model,
        instructions: `${instructions}${Option.isSome(cloned) ? " The repository is checked out at /work/repo." : ""}`,
        prompt: input.prompt
      })

      const seconds = (answered.step.ms / 1000).toFixed(1)

      const posted = yield* step(
        "post reply",
        Schema.Struct({ platform: Schema.String, channel: Schema.String, thread: Schema.String, text: Schema.String }),
        Effect.gen(function* () {
          const text = `${answered.value.text}\n\n_${input.model} · ${answered.value.tools.length} tool calls · ${seconds}s · $${answered.value.cost.toFixed(4)}_`
          yield* (yield* Chat).post(input.place, text)

          return { ...input.place, text }
        }),
        () => `posted to ${input.place.platform}`
      )

      const closed = yield* closeBox(box)

      return {
        answer: answered.value.text,
        steps: [
          opened.step,
          ...Option.toArray(Option.map(cloned, (done) => done.step)),
          answered.step,
          posted.step,
          closed.step
        ]
      }
    },
    closeOnFailure,
    recorded("Reply")
  )
)
