import { AskInput, AskResult, RunFailed } from "@tether/client"
import { Effect, Option } from "effect"
import { Workflow } from "effect/workflow"
import { boxFor, closeBox, closeOnFailure, inBox, recorded, openBox, run, think, usageOf } from "../Steps.ts"

export const Ask = Workflow.make("Ask", {
  payload: AskInput,
  success: AskResult,
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const instructions =
  "You work inside a disposable Linux box at /work. Use your tools to look before you answer. Be brief and concrete."

export const AskLayer = Ask.toLayer(
  Effect.fn("Ask")(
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
        instructions: Option.isSome(cloned)
          ? `${instructions} The repository is checked out at /work/repo.`
          : instructions,
        prompt: input.prompt
      })

      const closed = yield* closeBox(box)

      return {
        box,
        steps: [opened.step, ...Option.toArray(Option.map(cloned, (done) => done.step)), answered.step, closed.step],
        answer: answered.value.text,
        usage: usageOf(input.model, answered.value)
      }
    },
    closeOnFailure,
    recorded("Ask")
  )
)
