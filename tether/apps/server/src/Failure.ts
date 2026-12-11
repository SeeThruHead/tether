import { Cause, Predicate, Record } from "effect"

export type FailureKind = "failure" | "defect" | "interrupt"

export type FailureRecord = {
  readonly tag: string
  readonly message: string
  readonly kind: FailureKind
  readonly detail: Readonly<Record<string, unknown>> | null
  readonly stack: string
}

const hidden = new Set(["_tag", "message", "stack", "name"])

const tagOf = (value: unknown, fallback: string): string => {
  if (Predicate.hasProperty(value, "_tag") && Predicate.isString(value._tag)) return value._tag

  if (value instanceof Error) return value.name

  return fallback
}

const messageOf = (value: unknown): string => {
  if (Predicate.hasProperty(value, "message") && Predicate.isString(value.message)) return value.message

  if (Predicate.isString(value)) return value

  return String(value)
}

const detailOf = (value: unknown): Readonly<Record<string, unknown>> | null => {
  if (!Predicate.isObject(value)) return null
  const fields = Record.filter({ ...value }, (_, key) => !hidden.has(key))

  return Record.isEmptyRecord(fields) ? null : fields
}

const described = (
  value: unknown,
  kind: FailureKind,
  fallback: string,
  cause: Cause.Cause<unknown>
): FailureRecord => ({
  tag: tagOf(value, fallback),
  message: messageOf(value),
  kind,
  detail: detailOf(value),
  stack: Cause.pretty(cause)
})

export const attemptStatus = (failure: FailureRecord): "interrupted" | "failed" =>
  failure.kind === "interrupt" ? "interrupted" : "failed"

export const failureOf = (cause: Cause.Cause<unknown>): FailureRecord => {
  const failed = cause.reasons.find(Cause.isFailReason)

  if (failed !== undefined) return described(failed.error, "failure", "Error", cause)
  const died = cause.reasons.find(Cause.isDieReason)

  if (died !== undefined) return described(died.defect, "defect", "Defect", cause)

  return {
    tag: "Interrupted",
    message: "the step was interrupted",
    kind: "interrupt",
    detail: null,
    stack: Cause.pretty(cause)
  }
}
