import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Sandbox } from "@tether/sandbox"
import { Ward } from "@tether/ward"
import { Effect, Layer, Option, Stream, String } from "effect"
import { Command } from "effect/cli"
import { TestConsole } from "effect/testing"
import { type DemoInput, makeDemo, steps } from "./Demo.ts"

const boxes = (reused: boolean) => (input: DemoInput) =>
  Layer.mergeAll(
    Layer.succeed(
      Sandbox,
      Sandbox.of({
        name: input.name,
        image: "tether-sandbox:abc",
        reused: { image: reused, box: reused },
        exec: (command) => Effect.succeed({ exitCode: 0, stdout: `ran ${command}\n`, stderr: "" }),
        upload: () => Effect.void,
        attach: (command) => Effect.succeed(command),
        remove: Effect.void,
        seal: Effect.void,
        unseal: Effect.void
      })
    ),
    Layer.succeed(
      Ward,
      Ward.of({
        authority: "CA",
        admit: () => Effect.succeed("http://t:ward@ward:1"),
        decisions: Stream.make(
          { box: input.name, outcome: "allowed" as const, target: "GET api.github.com/user", message: Option.none() },
          {
            box: input.name,
            outcome: "denied" as const,
            target: "POST api.github.com/graphql",
            message: Option.some("no")
          }
        )
      })
    )
  )

const logged = (reused: boolean, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* Command.runWith(makeDemo(boxes(reused)), { version: "0" })(args)

    return (yield* TestConsole.logLines).join("\n")
  }).pipe(Effect.provide([TestConsole.layer, BunServices.layer]))

describe("ward demo", () => {
  it.live("runs every step in the box and prints what the ward decided", () =>
    Effect.gen(function* () {
      const output = yield* logged(false, ["--name", "demo-box", "--repo", "o/r"])

      expect(output).toContain("box demo-box: image tether-sandbox:abc built, box started")
      expect(output).toContain("  ward allowed    GET api.github.com/user")
      expect(output).toContain("  ward denied     POST api.github.com/graphql\n             -> no")
      expect(output).toContain("  | ran gh api user --jq .login")
      expect(steps("o/r").every((step) => String.includes(`## ${step.title}`)(output))).toBe(true)
    })
  )

  it.live("says when the image and box were reused", () =>
    Effect.gen(function* () {
      const output = yield* logged(true, [])
      expect(output).toContain("box tether-ward-demo: image tether-sandbox:abc found, box reattached")
    })
  )
})
