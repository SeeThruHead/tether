import { LabelInput, LabelResult, RunFailed } from "@tether/client"
import { Array, Effect, Schema, String } from "effect"
import { Workflow } from "effect/workflow"
import { Forges } from "../Forge.ts"
import {
  boxFor,
  closeBox,
  closeOnFailure,
  inBox,
  forgeReads,
  recorded,
  openBox,
  run,
  step,
  think,
  usageOf
} from "../Steps.ts"

export const Label = Workflow.make("Label", {
  payload: LabelInput,
  success: LabelResult,
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const Decision = Schema.Struct({ labels: Schema.Array(Schema.String), reason: Schema.String })

const LabelInfo = Schema.Struct({ id: Schema.Finite, name: Schema.String, description: Schema.NullOr(Schema.String) })

const instructions = [
  "You label pull requests. The pull request is checked out at /work/repo on a branch named pr, and origin/main is the base.",
  "Read the change with `git -C /work/repo diff origin/main...pr` and look at whatever else you need.",
  "If the change touches code with tests, run them with `bun test` in /work/repo.",
  "Pick only labels from the list you are given, as few as describe the change honestly, then call decide."
].join(" ")

export const LabelLayer = Label.toLayer(
  Effect.fn("Label")(
    function* (input, executionId) {
      const repo = { owner: input.owner, repo: input.repo }
      const forge = input.forge ?? "gitea"
      const box = boxFor(executionId)

      const pull = yield* step(
        "read pull request",
        Schema.Struct({
          title: Schema.String,
          body: Schema.String,
          files: Schema.Array(Schema.String),
          url: Schema.String,
          ref: Schema.String,
          clone: Schema.String
        }),
        Effect.gen(function* () {
          const client = (yield* Forges).get(forge)
          const found = yield* client.pull(repo, input.number)
          const files = yield* client.files(repo, input.number)

          return {
            title: found.title,
            body: found.body ?? "",
            url: found.html_url,
            ref: found.head.ref,
            clone: found.head.repo?.clone_url ?? `${client.cloneBase}/${input.owner}/${input.repo}.git`,
            files: Array.map(files, (file) => `${file.status} ${file.filename} +${file.additions} -${file.deletions}`)
          }
        }),
        (found) => `${found.title} (${found.files.length} files)`,
        { input: { forge, repo, number: input.number }, retry: forgeReads }
      )

      const catalogue = yield* step(
        "read labels",
        Schema.Array(LabelInfo),
        Effect.gen(function* () {
          return yield* (yield* Forges).get(forge).labels(repo)
        }),
        (labels) =>
          Array.join(
            Array.map(labels, (label) => label.name),
            ", "
          ),
        { input: { forge, repo }, retry: forgeReads }
      )

      const names = Array.map(catalogue.value, (label) => label.name)
      const opened = yield* openBox(box)

      const cloned = yield* run(
        box,
        "check out the pull request",
        `rm -rf repo && git clone -q ${pull.value.clone} repo && cd repo && git fetch -q origin ${pull.value.ref}:pr && git checkout -q pr && git log -1 --format='%h %s'`
      )

      const decided = yield* think({
        key: executionId,
        access: inBox(box),
        model: input.model,
        instructions,
        prompt: [
          `Pull request #${input.number}: ${pull.value.title}`,
          pull.value.body,
          `Changed files:\n${Array.join(pull.value.files, "\n")}`,
          `Labels you may use:\n${Array.join(
            Array.map(catalogue.value, (label) => `- ${label.name}: ${label.description ?? ""}`),
            "\n"
          )}`
        ].join("\n\n"),
        decision: {
          description: "Record the labels this pull request should carry and why.",
          schema: {
            type: "object",
            properties: {
              labels: { type: "array", items: { type: "string", enum: names } },
              reason: { type: "string", description: "One or two sentences a reviewer can check." }
            },
            required: ["labels", "reason"],
            additionalProperties: false
          }
        }
      })

      const decision = yield* Schema.decodeUnknownEffect(Decision)(decided.value.decision).pipe(
        Effect.mapError((error) => new RunFailed({ step: "agent", detail: `no usable decision: ${error.message}` }))
      )

      const chosen = Array.filter(catalogue.value, (label) => decision.labels.includes(label.name))
      const usage = usageOf(input.model, decided.value)

      const applied = yield* step(
        "apply labels",
        Schema.Struct({ labels: Schema.Array(Schema.String), comment: Schema.String }),
        Effect.gen(function* () {
          const client = (yield* Forges).get(forge)

          const comment = [
            `**tether labelled this:** ${Array.join(
              Array.map(chosen, (label) => `\`${label.name}\``),
              " "
            )}`,
            "",
            decision.reason,
            "",
            `<sub>run ${String.substring(0, 12)(executionId)} · ${input.model} · ${usage.turns} turns · ${usage.toolCalls} tool calls · $${usage.costUsd.toFixed(4)}</sub>`
          ].join("\n")

          yield* client.addLabels(repo, input.number, chosen)
          yield* client.comment(repo, input.number, comment)

          return { labels: Array.map(chosen, (label) => label.name), comment }
        }),
        () =>
          Array.join(
            Array.map(chosen, (label) => label.name),
            ", "
          )
      )

      const closed = yield* closeBox(box)

      return {
        box,
        steps: [pull.step, catalogue.step, opened.step, cloned.step, decided.step, applied.step, closed.step],
        labels: Array.map(chosen, (label) => label.name),
        reason: decision.reason,
        usage
      }
    },
    closeOnFailure,
    recorded("Label")
  )
)
