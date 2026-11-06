import { RunFailed } from "@tether/client"
import { Duration, Effect, Schema } from "effect"
import { DurableClock, DurableDeferred, Workflow } from "effect/workflow"
import { Chat, Place } from "../chat/Chat.ts"
import { RunsRepo } from "../RunsRepo.ts"
import { type Access, boxFor, closeBox, closeOnFailure, note, openBox, recorded, run, step, think } from "../Steps.ts"

export const Persona = Schema.Literals(["engineer", "support", "product", "customer"])
export type Persona = typeof Persona.Type

export const Thread = Workflow.make("Thread", {
  payload: {
    requestId: Schema.String,
    place: Place,
    persona: Persona,
    prompt: Schema.String,
    repo: Schema.String,
    helpCenter: Schema.String,
    model: Schema.String,
    checkInSeconds: Schema.Finite,
    checkIns: Schema.Finite
  },
  success: Schema.Struct({ turns: Schema.Finite, ended: Schema.String }),
  error: RunFailed,
  idempotencyKey: (input) => input.requestId
})

const voices: Record<Persona, string> = {
  engineer:
    "You are tether, helping an engineer in Slack. The code is checked out at /work/repo; read it, run it and run the tests before you answer. Be precise and brief, and name files and functions.",
  support:
    "You are tether, helping a support engineer working a customer case (a PSA). You can read the code at /work/repo and search the customer help center. Check what the code actually does, say where the help center agrees or disagrees with it, and give the support engineer a reply they can send the customer.",
  product:
    "You are tether, answering a product manager. The code is at /work/repo and you can run it. Explain how the logic works in product terms: the rule in plain words, a worked example with real numbers you computed by running the code, the edge cases and anything surprising. Mention files only at the end, briefly. Also check the help center and flag anything it says that the code does not do.",
  customer:
    "You are Wendy, Acme's support assistant, talking to a customer. You can only use the help center; you have no access to code or internal systems, so never guess at internals. Answer from the articles, quote the policy that applies, work through their numbers if they give any, and offer to pass them to a person if the articles do not cover it."
}

const accessFor = (persona: Persona, box: string, helpCenter: string): Access =>
  persona === "customer"
    ? { _tag: "knowledge", baseUrl: helpCenter }
    : persona === "engineer"
      ? { _tag: "box", box }
      : { _tag: "box", box, helpCenter }

export const messageDeferred = (turn: number) => DurableDeferred.make(`message ${turn}`, { success: Schema.String })

const Woke = Schema.Union([Schema.TaggedStruct("message", { text: Schema.String }), Schema.TaggedStruct("wake", {})])

export const ThreadLayer = Thread.toLayer(
  Effect.fn("Thread")(
    function* (input, executionId) {
      const box = boxFor(executionId)
      const access = accessFor(input.persona, box, input.helpCenter)

      const answer = Effect.fnUntraced(function* (turn: number, message: string) {
        if (access._tag === "box") {
          yield* openBox(box, ` ${turn}`)
          yield* run(box, `clone ${turn}`, `rm -rf repo && git clone -q ${input.repo} repo && echo cloned`)
        }
        const answered = yield* think({
          key: `${executionId}/${turn}`,
          name: `agent ${turn}`,
          conversation: executionId,
          access,
          model: input.model,
          instructions: voices[input.persona],
          prompt: message
        })
        yield* step(
          `post reply ${turn}`,
          Schema.Struct({ platform: Schema.String, channel: Schema.String, text: Schema.String }),
          Effect.gen(function* () {
            const text =
              input.place.platform === "intercom"
                ? answered.value.text
                : `${answered.value.text}\n\n_${input.model} · ${answered.value.tools.length} tool calls · $${answered.value.cost.toFixed(4)}_`
            yield* (yield* Chat).post(input.place, text)
            return { platform: input.place.platform, channel: input.place.channel, text }
          }),
          () => `replied in ${input.place.platform}`
        )
        if (access._tag === "box") yield* closeBox(box, ` ${turn}`)
      })

      const waitFor = Effect.fnUntraced(function* (turn: number) {
        const pending = yield* step(
          `check messages ${turn}`,
          Schema.Array(Schema.String),
          Effect.gen(function* () {
            return yield* (yield* RunsRepo).take(executionId)
          }),
          (messages) => `${messages.length} waiting`
        )
        if (pending.value.length > 0) return { _tag: "message" as const, text: pending.value.join("\n\n") }

        yield* note("listening", `message ${turn}`, true)
        yield* note(
          "waiting",
          `turn ${turn}: for a reply in the thread, or until the check-in in ${Duration.format(Duration.seconds(input.checkInSeconds))}`,
          true
        )
        const woke = yield* DurableDeferred.raceAll({
          name: `wait ${turn}`,
          success: Woke,
          error: Schema.Never,
          effects: [
            Effect.map(DurableDeferred.await(messageDeferred(turn)), (text) => ({ _tag: "message" as const, text })),
            Effect.as(
              DurableClock.sleep({
                name: `check-in ${turn}`,
                duration: Duration.seconds(input.checkInSeconds),
                inMemoryThreshold: 0
              }),
              { _tag: "wake" as const }
            )
          ]
        })
        if (woke._tag === "wake") return woke

        const queued = yield* step(
          `read message ${turn}`,
          Schema.Array(Schema.String),
          Effect.gen(function* () {
            return yield* (yield* RunsRepo).take(executionId)
          }),
          (messages) => `${messages.length} new`
        )
        return { _tag: "message" as const, text: queued.value.join("\n\n") }
      })

      const converse: (
        turn: number,
        message: string,
        checkIns: number
      ) => Effect.Effect<
        { readonly turns: number; readonly ended: string },
        RunFailed,
        Effect.Services<ReturnType<typeof answer>> | Effect.Services<ReturnType<typeof waitFor>>
      > = Effect.fnUntraced(function* (turn, message, checkIns) {
        yield* answer(turn, message)
        const next = yield* waitFor(turn)
        if (next._tag === "message") return yield* converse(turn + 1, next.text, checkIns)
        yield* note(
          "woke",
          `turn ${turn}: check-in timer after ${Duration.format(Duration.seconds(input.checkInSeconds))}`,
          true
        )
        if (checkIns >= input.checkIns) {
          yield* step(
            `close thread ${turn}`,
            Schema.Void,
            Effect.gen(function* () {
              yield* (yield* Chat).post(
                input.place,
                "I'll close this thread now. Mention me again if anything comes up."
              )
            }),
            () => "closed the thread"
          )
          return { turns: turn, ended: "no reply after the last check-in" }
        }
        return yield* converse(
          turn + 1,
          "It is now later (your check-in timer woke you). Nobody has replied since your last message. Check in briefly: summarise where things stand in one or two lines and ask whether anything is still open.",
          checkIns + 1
        )
      })

      return yield* converse(1, input.prompt, 0)
    },
    closeOnFailure,
    recorded("Thread")
  )
)
