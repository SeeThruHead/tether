import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import * as Endpoint from "./Endpoint.ts"

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  reason: Schema.String
}) {}

const Ping = Endpoint.call("ping", {
  description: "Answer with the text it was sent.",
  payload: Schema.Struct({ text: Schema.String }),
  success: Schema.String,
  error: Refused
})

const Watch = Endpoint.stream("watch", {
  description: "Every change to a thing, as it happens.",
  payload: Schema.Struct({ id: Schema.String }),
  success: Schema.Finite
})

describe("an endpoint declared once", () => {
  it("gives its RPC and its MCP tool the same name, payload, success and error", () => {
    expect(Ping.rpc._tag).toBe("ping")
    expect(Ping.tool.name).toBe("ping")
    expect(Ping.tool.description).toBe("Answer with the text it was sent.")
    expect(Ping.tool.parametersSchema).toBe(Ping.rpc.payloadSchema)
    expect(Ping.tool.successSchema).toBe(Ping.rpc.successSchema)
    expect(Ping.tool.failureSchema).toBe(Ping.rpc.errorSchema)
  })

  it("makes a streaming RPC, which has no tool because MCP tools cannot stream", () => {
    expect(Watch.rpc._tag).toBe("watch")
    expect(Object.keys(Watch)).not.toContain("tool")
  })

  it("derives the RPC group and the toolkit from the same endpoints", () => {
    const group = Endpoint.group(Ping, Watch)
    const toolkit = Endpoint.toolkit(Ping)

    expect([...group.requests.keys()]).toEqual(["ping", "watch"])
    expect(Object.keys(toolkit.tools)).toEqual(["ping"])
  })
})
