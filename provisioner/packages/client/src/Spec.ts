import { Array, Effect, Order, Record, Schema, String } from "effect"
import { Digest } from "effect/crypto"

export const schema = Schema.Struct({
  from: Schema.String,
  packages: Schema.Array(Schema.String),
  env: Schema.Record(Schema.String, Schema.String),
  files: Schema.Record(Schema.String, Schema.String),
  setup: Schema.Array(Schema.String)
})

export type Spec = typeof schema.Type

export const from = (image: string): Spec => ({ from: image, packages: [], env: {}, files: {}, setup: [] })

const sorted = (names: ReadonlyArray<string>): ReadonlyArray<string> => Array.sort(Array.dedupe(names), Order.String)

export const install =
  (...names: ReadonlyArray<string>) =>
  (spec: Spec): Spec => ({ ...spec, packages: sorted([...spec.packages, ...names]) })

export const uninstall =
  (...names: ReadonlyArray<string>) =>
  (spec: Spec): Spec => ({ ...spec, packages: Array.difference(spec.packages, names) })

export const env =
  (name: string, value: string) =>
  (spec: Spec): Spec => ({ ...spec, env: { ...spec.env, [name]: value } })

export const unsetEnv =
  (name: string) =>
  (spec: Spec): Spec => ({ ...spec, env: Record.remove(spec.env, name) })

export const file =
  (path: string, content: string) =>
  (spec: Spec): Spec => ({ ...spec, files: { ...spec.files, [path]: content } })

export const setup =
  (command: string) =>
  (spec: Spec): Spec => ({ ...spec, setup: [...spec.setup, command] })

const entries = (record: Readonly<Record<string, string>>) =>
  Array.sort(
    Record.toEntries(record),
    Order.mapInput(Order.String, ([key]: readonly [string, string]) => key)
  )

export const canonical = (spec: Spec): string =>
  JSON.stringify({ ...spec, env: entries(spec.env), files: entries(spec.files) })

export const hash = Effect.fn("Spec.hash")(function* (spec: Spec) {
  const digest = yield* Digest.Digest
  const hex = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(canonical(spec)))

  return String.slice(0, 16)(hex)
})
