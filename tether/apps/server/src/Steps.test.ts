import { describe, expect, it } from "@effect/vitest"
import { BoxName, ProvisionerError } from "@tether/provisioner-client"
import { Effect, Ref } from "effect"
import type { Box, Level } from "./Boxes.ts"
import { harnessOf, withModel } from "./Steps.ts"

const boxWith = (seen: Ref.Ref<ReadonlyArray<string>>, start: Level, failing = false): Box => ({
  name: BoxName.make("tether-run"),
  image: "tether-box:abc",
  reused: { image: true, box: true },
  exec: () => Effect.succeed({ exitCode: 0, stdout: "", stderr: "" }),
  attach: (command) => Effect.succeed(command),
  upload: () => Effect.void,
  download: () => Effect.succeed(null),
  admitAs: (level) =>
    failing && level === "run"
      ? Effect.fail(new ProvisionerError({ action: "admit tether-run to the ward", detail: "the ward is gone" }))
      : Ref.update(seen, (all) => [...all, level]),
  level: Effect.succeed(start),
  claudeAuth: Effect.succeed("subscription"),
  seal: Effect.void,
  unseal: Effect.void,
  remove: Effect.void
})

describe("the agent step", () => {
  it("runs Claude models in Claude Code and every other model in Pi", () => {
    expect(["sonnet", "opus", "haiku", "claude-sonnet-5", "gpt-6-astra", "gpt-6-luna"].map(harnessOf)).toEqual([
      "claude",
      "claude",
      "claude",
      "claude",
      "pi",
      "pi"
    ])
  })

  it.effect("gives a box the model for the step and takes it away after, also when the step fails", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([])
      yield* withModel(boxWith(seen, "run"), Effect.void)
      yield* Effect.flip(withModel(boxWith(seen, "run"), Effect.fail("no")))
      const levels = yield* Ref.get(seen)

      expect(levels).toEqual(["with model", "run", "with model", "run"])
    })
  )

  it.effect("leaves a box that reaches only the model as it is, and carries on when the ward cannot narrow it", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([])
      yield* withModel(boxWith(seen, "model only"), Effect.void)
      const answer = yield* withModel(boxWith(seen, "run", true), Effect.succeed("answered"))
      const levels = yield* Ref.get(seen)

      expect(levels).toEqual(["with model"])
      expect(answer).toBe("answered")
    })
  )
})
