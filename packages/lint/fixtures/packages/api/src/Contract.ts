import { Schema } from "effect"
import { Tool, Toolkit } from "effect/ai"
import { Rpc, RpcGroup } from "effect/rpc"

export const ping = Rpc.make("ping", { success: Schema.String })
export const group = RpcGroup.make(ping)
export const tool = Tool.make("ping", { success: Schema.String })
export const toolkit = Toolkit.make(tool)
