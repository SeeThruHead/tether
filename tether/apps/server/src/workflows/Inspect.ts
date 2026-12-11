import { InspectInput, InspectResult, RunFailed } from "@tether/client"
import { Array, Effect, String } from "effect"
import { Workflow } from "effect/workflow"
import { boxFor, closeBox, closeOnFailure, recorded, openBox, run } from "../Steps.ts"

export const Inspect = Workflow.make("Inspect", {
  payload: InspectInput,
  success: InspectResult,
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const numbers = (text: string): ReadonlyArray<number> => Array.map(String.split(/\s+/)(String.trim(text)), Number)

export const InspectLayer = Inspect.toLayer(
  Effect.fn("Inspect")(
    function* (input, executionId) {
      const box = boxFor(executionId)
      const opened = yield* openBox(box)

      const cloned = yield* run(
        box,
        "clone",
        `rm -rf repo && git clone -q --depth 20 ${input.repo} repo && git -C repo log -1 --format='%h %s'`
      )

      const counted = yield* run(
        box,
        "count",
        "cd repo && git ls-files | wc -l && git ls-files -z | xargs -0 cat | wc -l"
      )

      const installed = yield* run(box, "install", "cd repo && bun install 2>&1 | tail -1", true)
      const tested = yield* run(box, "test", "cd repo && bun test 2>&1 | tail -12", true)
      const closed = yield* closeBox(box)
      const [files, lines] = [...numbers(counted.value.stdout), 0, 0]

      return {
        box,
        steps: [opened.step, cloned.step, counted.step, installed.step, tested.step, closed.step],
        files,
        lines,
        lastCommit: String.trim(cloned.value.stdout),
        testsPassed: tested.value.exitCode === 0,
        testOutput: String.trim(tested.value.stdout)
      }
    },
    closeOnFailure,
    recorded("Inspect")
  )
)
