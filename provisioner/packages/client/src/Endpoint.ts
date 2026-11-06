import { Schema } from "effect"
import { Tool, Toolkit } from "effect/ai"
import { Rpc, RpcGroup } from "effect/rpc"

type Payload = Schema.Struct<Schema.Struct.Fields>

type CallOptions<P extends Payload, Success extends Schema.Top, Failure extends Schema.Top> = {
  readonly description: string
  readonly payload: P
  readonly success: Success
  readonly error: Failure
}

type StreamOptions<P extends Payload, Success extends Schema.Top> = {
  readonly description: string
  readonly payload: P
  readonly success: Success
}

export const call = <
  const Name extends string,
  P extends Payload,
  Success extends Schema.Top,
  Failure extends Schema.Top
>(
  name: Name,
  options: CallOptions<P, Success, Failure>
) => ({
  name,
  description: options.description,
  rpc: Rpc.make(name, { payload: options.payload, success: options.success, error: options.error }),
  tool: Tool.make(name, {
    description: options.description,
    parameters: options.payload,
    success: options.success,
    failure: options.error,
    failureMode: "return"
  })
})

export const stream = <const Name extends string, P extends Payload, Success extends Schema.Top>(
  name: Name,
  options: StreamOptions<P, Success>
) => ({
  name,
  description: options.description,
  rpc: Rpc.make(name, { payload: options.payload, success: options.success, stream: true })
})

export const group = <const Endpoints extends ReadonlyArray<{ readonly rpc: Rpc.Any }>>(...endpoints: Endpoints) =>
  RpcGroup.make(...endpoints.map((endpoint): Endpoints[number]["rpc"] => endpoint.rpc))

export const toolkit = <const Endpoints extends ReadonlyArray<{ readonly tool: Tool.Any }>>(...endpoints: Endpoints) =>
  Toolkit.make(...endpoints.map((endpoint): Endpoints[number]["tool"] => endpoint.tool))
