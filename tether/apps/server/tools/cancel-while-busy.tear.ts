import { assert, choice, test, type Choice } from "@anomaly/tear/mbt"
import { type Act, ended, tetherHost } from "./tear-cancel-host.ts"

const script: ReadonlyArray<Act> = [{ op: "mention" }, { op: "cancelOnLastWake", run: 0 }, { op: "wait", ms: 1500 }]

export default test<Act, undefined, { tether: typeof tetherHost }>({
  id: "tether-cancel-while-busy",
  description: "a cancel accepted while the run is working, not waiting, still stops it",
  maxSteps: script.length,
  hosts: { tether: tetherHost },
  choices: (w): Array<Choice<Act>> => script.slice(w.step - 1, w.step).map((action) => choice(action)),
  act(w, action) {
    w.hosts.tether.send(action)
  },
  check(w) {
    w.snapshots.tether.runs.filter(ended).forEach((run) => {
      assert(
        !run.cancelAccepted || run.status === "cancelled",
        "accepted-cancel-cancels",
        `run ${run.run} ended ${run.status} after tether accepted its cancel (${run.events.join(", ")})`
      )
    })
  }
})
