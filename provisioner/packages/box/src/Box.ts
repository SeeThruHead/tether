import { Spec } from "@tether/sandbox"
import { Array, Pipeable } from "effect"
import type { Credentials, ReadOnlyPaths, SecretFiles, SecretName } from "./Needs.ts"

export type Held = { readonly secret: SecretName; readonly path: string }

export type Box<R> = Pipeable.Pipeable & {
  readonly spec: Spec.Spec
  readonly readOnly: ReadonlyArray<string>
  readonly held: ReadonlyArray<Held>
  readonly "~requires"?: (_: never) => R
}

export type AnyBox = Omit<Box<never>, "~requires">

export const image = (spec: Spec.Spec): Box<never> => ({ ...Pipeable.Prototype, spec, readOnly: [], held: [] })

export const spec =
  (change: (spec: Spec.Spec) => Spec.Spec) =>
  <R>(box: Box<R>): Box<R> => ({ ...box, spec: change(box.spec) })

export const install = (...names: ReadonlyArray<string>) => spec(Spec.install(...names))

export const setup = (command: string) => spec(Spec.setup(command))

export const env = (name: string, value: string) => spec(Spec.env(name, value))

export const file = (path: string, content: string) => spec(Spec.file(path, content))

export const readOnly =
  (...paths: ReadonlyArray<string>) =>
  <R>(box: Box<R>): Box<R | ReadOnlyPaths> => ({ ...box, readOnly: Array.dedupe([...box.readOnly, ...paths]) })

export const secret =
  (name: SecretName, path: string) =>
  <R>(box: Box<R>): Box<R | Credentials | SecretFiles> => ({ ...box, held: [...box.held, { secret: name, path }] })
