import { Runs } from "@tether/client"
import { Effect } from "effect"
import { cancelRun } from "./Cancel.ts"
import { Ask } from "./workflows/Ask.ts"
import { Change } from "./workflows/Change.ts"
import { Inspect } from "./workflows/Inspect.ts"
import { Label } from "./workflows/Label.ts"
import { Review } from "./workflows/Review.ts"

export const RunsHandlers = Runs.toLayer(
  Effect.succeed({
    inspect: (input) => Inspect.execute(input),
    ask: (input) => Ask.execute(input),
    label: (input) => Label.execute(input),
    change: (input) =>
      Effect.map(
        Change.execute({ ...input, forge: "gitea", requestedBy: "the tether CLI", checkIns: 3 }, { discard: true }),
        (runId) => ({ runId })
      ),
    review: (input) =>
      Effect.map(Review.execute({ ...input, forge: "gitea", checkIns: 3 }, { discard: true }), (runId) => ({ runId })),
    cancel: cancelRun
  })
)
