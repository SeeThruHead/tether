import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { LabelInput, RunFailed, Runs } from "./Runs.ts"

describe("Runs", () => {
  it("names the step that failed and why", () => {
    expect(new RunFailed({ step: "clone", detail: "exit 128" }).message).toBe("clone failed: exit 128")
  })

  it("offers inspect, ask, label, change, review and cancel", () => {
    expect([...Runs.requests.keys()]).toEqual(["inspect", "ask", "label", "change", "review", "cancel"])
  })

  it.effect("reads a label request without a forge, defaulting to Gitea at the call site", () =>
    Effect.gen(function* () {
      const input = yield* Schema.decodeEffect(LabelInput)({
        requestId: "r",
        owner: "sth",
        repo: "tether-playground",
        number: 1,
        model: "gpt-6-luna"
      })

      expect(input.forge).toBeUndefined()
    })
  )
})
