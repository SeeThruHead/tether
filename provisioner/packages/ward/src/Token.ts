import { Schema } from "effect"

export const Token = Schema.NonEmptyString.pipe(Schema.brand("WardToken"))

export type Token = typeof Token.Type
