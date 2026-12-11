import { assert, choice, test, type Choice } from "@anomaly/tear/mbt"
import { type Act, ended, endingFor, lastEnding, type RunView, tetherHost } from "./tear-cancel-host.ts"

const cancelIgnored = (run: RunView) => run.cancelAccepted && run.status !== "cancelled"

const cancelOutcomeHolds = (run: RunView) => {
  assert(
    !cancelIgnored(run),
    "accepted-cancel-cancels",
    `run ${run.run} ended ${run.status} after tether accepted its cancel (${run.events.join(", ")})`
  )
  const ending = lastEnding(run)
  assert(
    ending === undefined || ending === endingFor(run.status),
    "status-matches-history",
    `run ${run.run} is ${run.status} but its history ends with ${ending} (${run.events.join(", ")})`
  )
}

export default test<Act, undefined, { tether: typeof tetherHost }>({
  id: "tether-cancel",
  description: "a cancel tether accepted ends the run as cancelled, and a run's status agrees with its history",
  maxSteps: 6,
  concurrency: 2,
  hosts: { tether: tetherHost },
  choices(w): Array<Choice<Act>> {
    const started = w.snapshots.tether?.runs.length ?? 0
    const cancels = Array.from({ length: started }, (_, run) => choice<Act>({ op: "cancel", run }, 3))

    return [
      choice<Act>({ op: "mention" }, started === 0 ? 4 : 1),
      choice<Act>({ op: "wait", ms: 300 }),
      choice<Act>({ op: "wait", ms: 900 }),
      ...cancels
    ]
  },
  act(w, action) {
    w.hosts.tether.send(action)
  },
  check(w) {
    assert(
      w.snapshots.tether.refusedAsUnknown === 0,
      "started-run-is-known",
      "tether refused to cancel a run it had just started, saying there is no such run"
    )
    w.snapshots.tether.runs.filter(ended).forEach(cancelOutcomeHolds)
  }
})
