import { describe, expect, it } from "@effect/vitest"
import { Cause, Schema } from "effect"
import { attemptStatus, failureOf } from "./Failure.ts"

class ForgeError extends Schema.TaggedError<ForgeError, { readonly brand: unique symbol }>()("ForgeError", {
  message: Schema.String,
  status: Schema.Finite
}) {}

describe("a failure, as the run log keeps it", () => {
  it("keeps a typed failure's tag, message and its other fields as detail", () => {
    const failure = failureOf(Cause.fail(new ForgeError({ message: "gitea answered 502", status: 502 })))

    expect(failure).toMatchObject({
      tag: "ForgeError",
      message: "gitea answered 502",
      kind: "failure",
      detail: { status: 502 }
    })
    expect(failure.stack).toContain("gitea answered 502")
  })

  it("names a plain failure Error and keeps a command's exit code and output", () => {
    const failure = failureOf(Cause.fail({ message: "exit 2: nope", exitCode: 2, stdout: "", stderr: "nope" }))

    expect(failure).toMatchObject({
      tag: "Error",
      kind: "failure",
      detail: { exitCode: 2, stdout: "", stderr: "nope" }
    })
  })

  it("calls a thrown bug a defect, by its class, with no detail", () => {
    const failure = failureOf(Cause.die(new TypeError("Cannot read properties of undefined (reading 'id')")))

    expect(failure).toMatchObject({ tag: "TypeError", kind: "defect", detail: null })
    expect(failure.message).toContain("reading 'id'")
  })

  it("says what a defect was when it is not an error at all", () => {
    expect(failureOf(Cause.die("boom"))).toMatchObject({ tag: "Defect", message: "boom", kind: "defect", detail: null })
    expect(failureOf(Cause.die(42))).toMatchObject({ message: "42" })
  })

  it("records an interrupt as one, and its attempt as interrupted rather than failed", () => {
    expect(failureOf(Cause.interrupt())).toMatchObject({ tag: "Interrupted", kind: "interrupt", detail: null })
    expect([attemptStatus(failureOf(Cause.interrupt())), attemptStatus(failureOf(Cause.fail("no")))]).toEqual([
      "interrupted",
      "failed"
    ])
  })
})
