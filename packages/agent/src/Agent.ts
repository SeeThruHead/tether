import { Array, Context, Effect, Layer, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import * as Pi from "./pi/Pi.ts"

export class AgentError extends Schema.TaggedError<AgentError, { readonly brand: unique symbol }>()("AgentError", {
  detail: Schema.String
}) {
  override get message() {
    return `the agent failed: ${this.detail}`
  }
}

const fail = (error: unknown) => new AgentError({ detail: error instanceof Error ? error.message : String(error) })

export class Agent extends Context.Service<
  Agent,
  {
    readonly daemon: string
    ask(input: {
      readonly key: string
      readonly conversation?: string
      readonly box?: { readonly id: string; readonly cwd: string; readonly command: ReadonlyArray<string> }
      readonly knowledge?: { readonly baseUrl: string }
      readonly model: string
      readonly instructions: string
      readonly prompt: string
      readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
    }): Effect.Effect<Pi.Answer, AgentError>
  }
>()("tether/agent/Agent") {
  static readonly layerWith =
    (pi: Pick<typeof Pi, "ask" | "daemonFor">) =>
    (options: { readonly directory: string; readonly credentials: string; readonly arch: "arm64" | "x64" }) =>
      Layer.succeed(
        Agent,
        Agent.of({
          daemon: pi.daemonFor(options.arch),
          ask: Effect.fn("Agent.ask")(function* (input) {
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
                    directory: `${options.directory}/${input.conversation ?? input.key}`,
                    credentials: options.credentials,
                    box: input.box,
                    knowledge: input.knowledge === undefined ? undefined : { ...input.knowledge, fetch },
                    model: input.model,
                    instructions: input.instructions,
                    prompt: input.prompt,
                    key: input.key,
                    decision: input.decision
                  },
                  signal
                ),
              catch: fail
            })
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

  static readonly layer = Agent.layerWith(Pi)
}
