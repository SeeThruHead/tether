import { describe, expect, it } from "@effect/vitest"
import { Spec } from "@tether/provisioner-client"
import { Policy } from "@tether/ward"
import { Redacted } from "effect"
import { runSpec } from "./Boxes.ts"
import { anthropicCredential, anthropicTokenOf, authOf, claudeBox, claudeVersion, modelPolicy } from "./ClaudeBox.ts"

const call = (method: string, path: string, host = "api.anthropic.com") => ({
  host,
  method,
  path,
  headers: {},
  body: new Uint8Array()
})

const run = { branch: "tether/x" }

describe("the Claude Code box", () => {
  it("lets a run call the model and read from Anthropic, and refuses anything else there with a reason", () => {
    const refused = Policy.decide(modelPolicy, call("POST", "/v1/files"), run)

    expect(Policy.decide(modelPolicy, call("POST", "/v1/messages"), run)).toEqual(Policy.allowed)
    expect(Policy.decide(modelPolicy, call("POST", "/v1/messages/count_tokens"), run)).toEqual(Policy.allowed)
    expect(Policy.decide(modelPolicy, call("GET", "/v1/models"), run)).toEqual(Policy.allowed)
    expect(refused._tag).toBe("Deny")
    expect(Policy.decide(modelPolicy, call("POST", "/v1/messages/batches"), run)._tag).toBe("Deny")
    expect(Policy.decide(modelPolicy, call("POST", "/v1/messages", "api.github.com"), run)._tag).toBe("Deny")
    expect(modelPolicy.intercept).toEqual(["api.anthropic.com"])
  })

  it("sends a subscription token as a bearer token and an API key as x-api-key", () => {
    const subscription = anthropicTokenOf(Redacted.make("sk-ant-oat01-abc"))
    const key = anthropicTokenOf(Redacted.make("sk-ant-api03-abc"))
    const bearer = anthropicCredential(subscription)
    const apiKey = anthropicCredential(key)

    expect([authOf(subscription), authOf(key)]).toEqual(["subscription", "api-key"])
    expect([bearer.hosts, Redacted.value(bearer.authorization), bearer.header]).toEqual([
      ["api.anthropic.com"],
      "Bearer sk-ant-oat01-abc",
      undefined
    ])
    expect([Redacted.value(apiKey.authorization), apiKey.header]).toEqual(["sk-ant-api03-abc", "x-api-key"])
  })

  it("installs a pinned Claude Code that calls nothing but the model and keeps its sessions in one place", () => {
    const spec = claudeBox(runSpec)

    expect(spec.setup).toContain(`npm install -g @anthropic-ai/claude-code@${claudeVersion}`)
    expect(spec.env).toMatchObject({
      CLAUDE_CONFIG_DIR: "/home/box/claude",
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1"
    })
    expect(Spec.from("x").env).toEqual({})
  })
})
