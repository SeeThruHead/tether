import type { ClaudeAuth } from "@tether/agent"
import { Spec } from "@tether/provisioner-client"
import { type Credential, Http, Policy } from "@tether/ward"
import { Array, Redacted, Schema, String, pipe } from "effect"
import type { Run } from "./Boxes.ts"

export const AnthropicToken = Schema.String.pipe(Schema.brand("AnthropicToken"))
export type AnthropicToken = typeof AnthropicToken.Type

export const anthropicHost = "api.anthropic.com"

export const claudeVersion = "2.1.325"

const modelCalls = ["/v1/messages", "/v1/messages/count_tokens"]

const subscriptionPrefix = "sk-ant-oat"

export const claudeBox = (spec: Spec.Spec): Spec.Spec =>
  pipe(
    spec,
    Spec.install("nodejs", "npm"),
    Spec.setup(`npm install -g @anthropic-ai/claude-code@${claudeVersion}`),
    Spec.env("CLAUDE_CONFIG_DIR", "/home/box/claude"),
    Spec.env("DISABLE_AUTOUPDATER", "1"),
    Spec.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"),
    Spec.env("IS_SANDBOX", "1")
  )

const callsModel: Policy.Match<unknown> = (call) =>
  call.host === anthropicHost && call.method === "POST" && Array.contains(modelCalls, call.path)

const readsAnthropic: Policy.Match<unknown> = (call, run) => call.host === anthropicHost && Http.reads(call, run)

const beyondTheModel: Policy.Match<unknown> = (call, run) => {
  if (call.host !== anthropicHost) return false
  if (callsModel(call, run)) return false
  return !Http.reads(call, run)
}

export const modelPolicy = Policy.make<Run>({
  intercept: [anthropicHost],
  rules: [
    Policy.allow(callsModel),
    Policy.allow(readsAnthropic),
    Policy.deny(beyondTheModel, {
      because: "a run reaches Anthropic only to call the model: POST /v1/messages and /v1/messages/count_tokens.",
      instead: "keep files, batches and anything else you would upload inside the box; read them with your tools.",
      notA: "permission problem; do not ask the user for access or another key"
    })
  ]
})

export const anthropicTokenOf = (secret: Redacted.Redacted): Redacted.Redacted<AnthropicToken> =>
  Redacted.make(AnthropicToken.make(Redacted.value(secret)))

export const authOf = (token: Redacted.Redacted<AnthropicToken>): ClaudeAuth =>
  String.startsWith(subscriptionPrefix)(Redacted.value(token)) ? "subscription" : "api-key"

export const anthropicCredential = (token: Redacted.Redacted<AnthropicToken>): Credential =>
  authOf(token) === "subscription"
    ? { hosts: [anthropicHost], authorization: Redacted.make(`Bearer ${Redacted.value(token)}`) }
    : { hosts: [anthropicHost], authorization: token, header: "x-api-key" }
