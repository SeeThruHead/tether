import { Array } from "effect"
import type { CallMatch, Match } from "./Policy.ts"

const readMethods = ["GET", "HEAD", "OPTIONS"]

export const reads: CallMatch = (call) => Array.contains(readMethods, call.method)

export const any =
  <C>(...matches: ReadonlyArray<Match<C>>): Match<C> =>
  (call, context) =>
    Array.some(matches, (match) => match(call, context))
