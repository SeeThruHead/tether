import { Duration, Option, Schema } from "effect"

export class AgentError extends Schema.TaggedError<AgentError, { readonly brand: unique symbol }>()("AgentError", {
  detail: Schema.String
}) {
  override get message() {
    return `the agent failed: ${this.detail}`
  }
}

export class OutOfTokens extends Schema.TaggedError<OutOfTokens, { readonly brand: unique symbol }>()("OutOfTokens", {
  detail: Schema.String,
  retryInMs: Schema.Finite
}) {
  override get message() {
    return `the model is out of tokens for now: ${this.detail}`
  }
}

const usageLimit = /usage limit|usage_limit_reached|usage_not_included|insufficient_quota/i
const shortLimit = /rate.?limit|too many requests|overloaded|\b429\b/i
const resetIn = /try again in ~?(\d+)\s*min/i

const afterUsageLimit = Duration.toMillis(Duration.minutes(30))
const afterShortLimit = Duration.toMillis(Duration.minutes(2))

export const outOfTokens = (detail: string): Option.Option<OutOfTokens> => {
  const minutes = resetIn.exec(detail)?.[1]

  if (minutes !== undefined)
    return Option.some(new OutOfTokens({ detail, retryInMs: Duration.toMillis(Duration.minutes(Number(minutes))) }))

  if (usageLimit.test(detail)) return Option.some(new OutOfTokens({ detail, retryInMs: afterUsageLimit }))

  if (shortLimit.test(detail)) return Option.some(new OutOfTokens({ detail, retryInMs: afterShortLimit }))

  return Option.none()
}
