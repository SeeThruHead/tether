import { Array, Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import type { Answer } from "./Answer.ts"
import { Mirror } from "./Mirror.ts"
import * as Pi from "./pi/Pi.ts"
import type { Reading } from "./Web.ts"

export class AgentError extends Schema.TaggedError<AgentError, { readonly brand: unique symbol }>()("AgentError", {
  detail: Schema.String
}) {
  override get message() {
    return `the agent failed: ${this.detail}`
  }
}

export class OutOfTokens extends Schema.TaggedError<OutOfTokens, { readonly brand: unique symbol }>()("OutOfTokens", {
  detail: Schema.String,
  retryInMs: Schema.Finite
}) {
  override get message() {
    return `the model is out of tokens for now: ${this.detail}`
  }
}

const usageLimit = /usage limit|usage_limit_reached|usage_not_included|insufficient_quota/i
const shortLimit = /rate.?limit|too many requests|overloaded|\b429\b/i
const resetIn = /try again in ~?(\d+)\s*min/i

const afterUsageLimit = Duration.toMillis(Duration.minutes(30))
const afterShortLimit = Duration.toMillis(Duration.minutes(2))

export const outOfTokens = (detail: string): Option.Option<OutOfTokens> => {
  const minutes = resetIn.exec(detail)?.[1]
  if (minutes !== undefined)
    return Option.some(new OutOfTokens({ detail, retryInMs: Duration.toMillis(Duration.minutes(Number(minutes))) }))
  if (usageLimit.test(detail)) return Option.some(new OutOfTokens({ detail, retryInMs: afterUsageLimit }))
  if (shortLimit.test(detail)) return Option.some(new OutOfTokens({ detail, retryInMs: afterShortLimit }))
  return Option.none()
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const fail = (error: unknown): AgentError | OutOfTokens =>
  Option.getOrElse(outOfTokens(messageOf(error)), () => new AgentError({ detail: messageOf(error) }))

export class Agent extends Context.Service<
  Agent,
  {
    readonly daemon: string
    ask(input: {
      readonly key: string
      readonly conversation?: string
      readonly box?: { readonly id: string; readonly cwd: string; readonly command: ReadonlyArray<string> }
      readonly knowledge?: { readonly baseUrl: string }
      readonly reading?: Reading
      readonly model: string
      readonly instructions: string
      readonly prompt: string
      readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
    }): Effect.Effect<Answer, AgentError | OutOfTokens>
  }
>()("tether/agent/Agent") {
  static readonly layerWith =
    (pi: Pick<typeof Pi, "ask" | "daemonFor">) =>
    (options: { readonly directory: string; readonly credentials: string; readonly arch: "arm64" | "x64" }) =>
      Layer.effect(
        Agent,
        Effect.map(Effect.service(Mirror), (mirror) =>
          Agent.of({
            daemon: pi.daemonFor(options.arch),
            ask: Effect.fn("Agent.ask")(function* (input) {
              const conversation = input.conversation ?? input.key
              const directory = `${options.directory}/${conversation}`
              yield* mirror
                .restore(directory, conversation)
                .pipe(Effect.catch((error) => Effect.logWarning(error.message)))
              yield* Effect.annotateCurrentSpan({
                "agent.model": input.model,
                "agent.box": input.box?.id ?? "none",
                "agent.tools": input.box === undefined ? "knowledge only" : "coding"
              })
              const fetch = yield* FetchHttpClient.Fetch
              const answer = yield* Effect.tryPromise({
                try: (signal) =>
                  pi.ask(
                    {
                      directory,
                      credentials: options.credentials,
                      box: input.box,
                      knowledge: input.knowledge === undefined ? undefined : { ...input.knowledge, fetch },
                      reading: input.reading === undefined ? undefined : { ...input.reading, fetch },
                      model: input.model,
                      instructions: input.instructions,
                      prompt: input.prompt,
                      key: input.key,
                      decision: input.decision
                    },
                    signal
                  ),
                catch: fail
              }).pipe(
                Effect.ensuring(
                  mirror.save(directory, conversation).pipe(Effect.catch((error) => Effect.logWarning(error.message)))
                )
              )
              const span = yield* Effect.currentSpan.pipe(Effect.orDie)
              const now = yield* Effect.clockWith((clock) => clock.currentTimeNanos)
              Array.forEach(answer.tools, (tool) =>
                span.event(`tool ${tool.name}`, now, { "tool.arguments": tool.arguments, "tool.failed": tool.failed })
              )
              yield* Effect.annotateCurrentSpan({
                "agent.turns": answer.turns,
                "agent.tool_calls": answer.tools.length,
                "agent.tokens.input": answer.tokens.input,
                "agent.tokens.output": answer.tokens.output,
                "agent.tokens.cached": answer.tokens.cached,
                "agent.cost_usd": answer.cost
              })

              return answer
            })
          })
        )
      )

  static readonly layer = Agent.layerWith(Pi)
}
