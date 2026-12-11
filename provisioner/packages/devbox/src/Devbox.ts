import { Context, Duration, Effect, Schema } from "effect"
import { BoxId, BoxName, Host, SshPublicKey, SshUser } from "./Ids.ts"

export const BoxStatus = Schema.TaggedUnion({
  Starting: {},
  Ready: {},
  Stopping: {},
  Stopped: {},
  Failed: { reason: Schema.String }
})

export type BoxStatus = typeof BoxStatus.Type

export const Labels = Schema.Record(Schema.String, Schema.String)

export type Labels = typeof Labels.Type

export const Box = Schema.Struct({
  id: BoxId,
  name: BoxName,
  status: BoxStatus,
  labels: Labels
})

export type Box = typeof Box.Type

export const BoxSize = Schema.Literals(["small", "default", "large", "xlarge"])

export type BoxSize = typeof BoxSize.Type

export type BoxSpec = {
  readonly name?: BoxName
  readonly size: BoxSize
  readonly idleStop: Duration.Duration
  readonly labels: Labels
}

export type ExecRequest = {
  readonly command: string
  readonly cwd?: string
  readonly timeout: Duration.Duration
}

export const ExecResult = Schema.Struct({
  exitCode: Schema.NullOr(Schema.Int),
  stdout: Schema.String,
  stderr: Schema.String,
  timedOut: Schema.Boolean
})

export type ExecResult = typeof ExecResult.Type

export const SshTarget = Schema.Struct({ host: Host, port: Schema.Int, user: SshUser, hostKey: Schema.String })

export type SshTarget = typeof SshTarget.Type

export class BoxNotFound extends Schema.TaggedError<BoxNotFound, { readonly brand: unique symbol }>()("BoxNotFound", {
  id: BoxId
}) {
  override get message() {
    return `no box ${this.id}; it was deleted or its data expired`
  }
}

export class NoCapacity extends Schema.TaggedError<NoCapacity, { readonly brand: unique symbol }>()("NoCapacity", {
  detail: Schema.String
}) {
  override get message() {
    return `the provider has no machine or start left right now: ${this.detail}`
  }
}

export class Rejected extends Schema.TaggedError<Rejected, { readonly brand: unique symbol }>()("Rejected", {
  detail: Schema.String
}) {
  override get message() {
    return `the provider refused the request: ${this.detail}`
  }
}

export class BoxFailed extends Schema.TaggedError<BoxFailed, { readonly brand: unique symbol }>()("BoxFailed", {
  id: BoxId,
  detail: Schema.String
}) {
  override get message() {
    return `box ${this.id} failed: ${this.detail}`
  }
}

export class TimedOut extends Schema.TaggedError<TimedOut, { readonly brand: unique symbol }>()("TimedOut", {
  id: BoxId,
  waitingFor: Schema.String
}) {
  override get message() {
    return `box ${this.id} did not become ${this.waitingFor} in time`
  }
}

export class Unreachable extends Schema.TaggedError<Unreachable, { readonly brand: unique symbol }>()("Unreachable", {
  detail: Schema.String
}) {
  override get message() {
    return `cannot reach the provider: ${this.detail}`
  }
}

export class DevboxError extends Schema.TaggedError<DevboxError, { readonly brand: unique symbol }>()("DevboxError", {
  reason: Schema.Union([BoxNotFound, NoCapacity, Rejected, BoxFailed, TimedOut, Unreachable])
}) {
  override get message() {
    return this.reason.message
  }
}

export class Devbox extends Context.Service<
  Devbox,
  {
    create(spec: BoxSpec): Effect.Effect<Box, DevboxError>
    get(id: BoxId): Effect.Effect<Box, DevboxError>
    list(labels: Labels): Effect.Effect<ReadonlyArray<Box>, DevboxError>
    stop(id: BoxId): Effect.Effect<Box, DevboxError>
    resume(id: BoxId): Effect.Effect<Box, DevboxError>
    fork(id: BoxId, labels: Labels): Effect.Effect<Box, DevboxError>
    exec(id: BoxId, request: ExecRequest): Effect.Effect<ExecResult, DevboxError>
    authorizeSsh(id: BoxId, key: SshPublicKey): Effect.Effect<SshTarget, DevboxError>
  }
>()("tether/devbox/Devbox") {}
