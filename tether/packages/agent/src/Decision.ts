import type { Schema } from "effect"

export type Decision = { readonly description: string; readonly schema: Schema.JsonObject }
