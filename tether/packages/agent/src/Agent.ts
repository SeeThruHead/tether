import { Array, Context, Effect, Layer, Option } from "effect"
import { FetchHttpClient } from "effect/http"
import type { Answer } from "./Answer.ts"
import { ClaudeCode, type ClaudeAsk } from "./claude/ClaudeCode.ts"
import { AgentError, OutOfTokens, outOfTokens } from "./Errors.ts"
import { Mirror } from "./Mirror.ts"
import * as Pi from "./pi/Pi.ts"
import type { Reading } from "./Web.ts"

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const fail = (error: unknown): AgentError | OutOfTokens =>
  Option.getOrElse(outOfTokens(messageOf(error)), () => new AgentError({ detail: messageOf(error) }))

export { AgentError, OutOfTokens, outOfTokens } from "./Errors.ts"

const toClaude = (
  claude: Option.Option<ClaudeCode["Service"]>,
  input: {
    readonly key: string
    readonly model: string
    readonly instructions: string
    readonly prompt: string
    readonly decision?: { readonly description: string; readonly schema: Record<string, unknown> }
  },
  to: ClaudeAsk,
  conversation: string
): Effect.Effect<Answer, AgentError | OutOfTokens> =>
  Option.match(claude, {
    onNone: () => Effect.fail(new AgentError({ detail: "Claude Code is not set up on this server" })),
    onSome: (service) =>
      service.ask({
        key: input.key,
        conversation,
        box: to.box,
        auth: to.auth,
        model: input.model,
        instructions: input.instructions,
        prompt: input.prompt,
        ...(input.decision === undefined ? {} : { decision: input.decision })
      })
  })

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
      readonly claude?: ClaudeAsk
    }): Effect.Effect<Answer, AgentError | OutOfTokens>
  }
>()("tether/agent/Agent") {
  static readonly layerWith =
    (pi: Pick<typeof Pi, "ask" | "daemonFor">) =>
    (options: { readonly directory: string; readonly credentials: string; readonly arch: "arm64" | "x64" }) =>
      Layer.effect(
        Agent,
        Effect.map(Effect.all([Effect.service(Mirror), Effect.serviceOption(ClaudeCode)]), ([mirror, claude]) =>
          Agent.of({
            daemon: pi.daemonFor(options.arch),
            ask: Effect.fn("Agent.ask")(function* (input) {
              const conversation = input.conversation ?? input.key
              if (input.claude !== undefined) return yield* toClaude(claude, input, input.claude, conversation)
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
