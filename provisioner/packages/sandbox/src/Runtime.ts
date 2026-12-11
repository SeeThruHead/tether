import { Context, type Effect, type Option, Schema } from "effect"
import type { Token } from "@tether/ward"
import type { Spec } from "./Spec.ts"

export const SandboxName = Schema.NonEmptyString.pipe(Schema.brand("SandboxName"))

export type SandboxName = typeof SandboxName.Type

export type ExecResult = {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export type Found = {
  readonly image: string
  readonly token: Token
  readonly running: boolean
}

export type Start = {
  readonly name: SandboxName
  readonly image: string
  readonly token: Token
  readonly proxy: string
}

export class SandboxError extends Schema.TaggedError<SandboxError, { readonly brand: unique symbol }>()(
  "SandboxError",
  { action: Schema.String, detail: Schema.String }
) {
  override get message() {
    return `could not ${this.action}: ${this.detail}`
  }
}

export class Runtime extends Context.Service<
  Runtime,
  {
    image(spec: Spec, tag: string): Effect.Effect<{ readonly built: boolean }, SandboxError>
    find(name: SandboxName): Effect.Effect<Option.Option<Found>, SandboxError>
    start(box: Start): Effect.Effect<void, SandboxError>
    resume(name: SandboxName): Effect.Effect<void, SandboxError>
    exec(name: SandboxName, command: string): Effect.Effect<ExecResult, SandboxError>
    remove(name: SandboxName): Effect.Effect<void, SandboxError>
    upload(name: SandboxName, from: string, to: string): Effect.Effect<void, SandboxError>
    attach(name: SandboxName, command: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, SandboxError>
    rename(from: SandboxName, to: SandboxName): Effect.Effect<void, SandboxError>
    seal(name: SandboxName): Effect.Effect<void, SandboxError>
    unseal(name: SandboxName): Effect.Effect<void, SandboxError>
  }
>()("tether/sandbox/Runtime") {}
