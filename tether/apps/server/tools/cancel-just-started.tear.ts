import { assert, choice, test, type Choice } from "@anomaly/tear/mbt"
import { type Act, tetherHost } from "./tear-cancel-host.ts"

const script: ReadonlyArray<Act> = [{ op: "mention" }, { op: "cancel", run: 0 }]

export default test<Act, undefined, { tether: typeof tetherHost }>({
  id: "tether-cancel-just-started",
  description: "a run tether has just answered with an id can be cancelled by that id",
  maxSteps: script.length,
  hosts: { tether: tetherHost },
  choices: (w): Array<Choice<Act>> => script.slice(w.step - 1, w.step).map((action) => choice(action)),
  act(w, action) {
    w.hosts.tether.send(action)
  },
  check(w) {
    assert(
      w.snapshots.tether.refusedAsUnknown === 0,
      "started-run-is-known",
      "tether refused to cancel a run it had just started, saying there is no such run"
    )
  }
})
