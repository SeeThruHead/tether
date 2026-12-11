import { RunFailed, Step, Usage } from "@tether/client"
import { Array, Effect, Option, Schema, String } from "effect"
import { Workflow } from "effect/workflow"
import { Jira } from "../Jira.ts"
import { boxFor, closeBox, closeOnFailure, inBox, openBox, recorded, run, step, think, usageOf } from "../Steps.ts"

export const Triage = Workflow.make("Triage", {
  payload: { requestId: Schema.String, key: Schema.String, model: Schema.String },
  success: Schema.Struct({
    steps: Schema.Array(Step),
    priority: Schema.String,
    labels: Schema.Array(Schema.String),
    fixed: Schema.Boolean,
    patch: Schema.String,
    usage: Usage
  }),
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const Decision = Schema.Struct({
  kind: Schema.String,
  priority: Schema.String,
  labels: Schema.Array(Schema.String),
  reproduced: Schema.Boolean,
  fixed: Schema.Boolean,
  comment: Schema.String
})

const areas = ["checkout", "pricing", "discounts", "docs", "ui", "infra"]

const instructions = [
  "You triage and debug bug reports for a small shop codebase, checked out at /work/repo in a disposable Linux box. Work like an engineer would:",
  "1. Read the code involved (read tool).",
  "2. Reproduce the bug by adding a failing test to the existing test file (edit or write), and run `bun test` in /work/repo to watch it fail.",
  "3. Try a minimal fix in the source with the edit tool, then run `bun test` again until every test passes. Keep the existing public API unless the bug requires changing it.",
  "Do not commit or push; tether collects your changes as a diff.",
  "Then call decide: the kind, a priority (Highest for money wrong for every customer, Low for cosmetic), the areas it touches, whether you reproduced it, whether your fix makes all tests pass, and a short comment for the engineer who picks it up (what you ran, what you saw, what you changed and why)."
].join(" ")

const repoIn = (text: string): Option.Option<string> =>
  Option.fromNullishOr(/https:\/\/(gitea\.sthloc\.vip|github\.com)\/[\w.-]+\/[\w.-]+/.exec(text)?.[0])

const fence = (text: string) => `\`\`\`\n${text}\n\`\`\``

export const TriageLayer = Triage.toLayer(
  Effect.fn("Triage")(
    function* (input, executionId) {
      const box = boxFor(executionId)

      const issue = yield* step(
        "read issue",
        Schema.Struct({ summary: Schema.String, description: Schema.String }),
        Effect.gen(function* () {
          const found = yield* (yield* Jira).issue(input.key)

          return { summary: found.fields.summary, description: found.fields.description ?? "" }
        }),
        (found) => `${input.key}: ${found.summary}`
      )

      const opened = yield* openBox(box)

      const cloned = yield* Option.match(repoIn(issue.value.description), {
        onNone: () => Effect.succeedNone,
        onSome: (url) => Effect.asSome(run(box, "clone", `rm -rf repo && git clone -q ${url} repo && echo cloned`))
      })

      const decided = yield* think({
        key: executionId,
        access: inBox(box),
        model: input.model,
        instructions,
        prompt: `${input.key}: ${issue.value.summary}\n\n${issue.value.description}`,
        decision: {
          description: "Record the triage of this issue once you have reproduced and tried to fix it.",
          schema: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["bug", "feature", "question", "support"] },
              priority: { type: "string", enum: ["Highest", "High", "Medium", "Low"] },
              labels: { type: "array", items: { type: "string", enum: areas } },
              reproduced: { type: "boolean" },
              fixed: { type: "boolean" },
              comment: { type: "string" }
            },
            required: ["kind", "priority", "labels", "reproduced", "fixed", "comment"],
            additionalProperties: false
          }
        }
      })

      const decision = yield* Schema.decodeUnknownEffect(Decision)(decided.value.decision).pipe(
        Effect.mapError((error) => new RunFailed({ step: "agent", detail: `no usable decision: ${error.message}` }))
      )

      const diff = yield* Option.isSome(cloned)
        ? Effect.asSome(
            run(
              box,
              "collect the patch",
              "cd repo && git add -A && git diff --cached --stat && git diff --cached",
              true
            )
          )
        : Effect.succeedNone

      const verified = yield* Option.isSome(cloned)
        ? Effect.asSome(run(box, "run the tests on the patch", "cd repo && bun test 2>&1 | tail -15", true))
        : Effect.succeedNone

      const patch = Option.match(diff, { onNone: () => "", onSome: (done) => String.trim(done.value.stdout) })
      const passes = Option.match(verified, { onNone: () => false, onSome: (done) => done.value.exitCode === 0 })
      const usage = usageOf(input.model, decided.value)

      const labels = [
        decision.kind,
        ...decision.labels,
        ...(decision.reproduced ? ["reproduced"] : []),
        ...(passes && patch !== "" ? ["fix-ready"] : [])
      ]

      const comment = [
        decision.comment,
        ...(patch === "" ? [] : ["", `Proposed patch (tests ${passes ? "pass" : "fail"} with it):`, fence(patch)]),
        "",
        `(tether triage: ${decision.kind}, ${decision.priority}, ${decision.reproduced ? "reproduced" : "not reproduced"} · ${input.model} · ${usage.toolCalls} tool calls · $${usage.costUsd.toFixed(4)})`
      ].join("\n")

      const updated = yield* step(
        "update issue",
        Schema.Struct({ priority: Schema.String, labels: Schema.Array(Schema.String), comment: Schema.String }),
        Effect.gen(function* () {
          const jira = yield* Jira
          yield* jira.update(input.key, { labels, priority: decision.priority })
          yield* jira.comment(input.key, comment)

          return { priority: decision.priority, labels, comment }
        }),
        () =>
          `set ${decision.priority}, labels ${Array.join(labels, ", ")}, commented${patch === "" ? "" : " with the patch"}`
      )

      const closed = yield* closeBox(box)

      return {
        steps: [
          issue.step,
          opened.step,
          ...Option.toArray(Option.map(cloned, (done) => done.step)),
          decided.step,
          ...Option.toArray(Option.map(diff, (done) => done.step)),
          ...Option.toArray(Option.map(verified, (done) => done.step)),
          updated.step,
          closed.step
        ],
        priority: decision.priority,
        labels,
        fixed: passes && patch !== "",
        patch,
        usage
      }
    },
    closeOnFailure,
    recorded("Triage")
  )
)
