import { type Credential, type Policy, type Token, Ward, type WardError } from "@tether/ward"
import { Context, Effect, Layer, type Scope } from "effect"
import { SandboxError } from "./Runtime.ts"

export type Admission<C> = {
  readonly box: string
  readonly token: Token
  readonly policy: Policy.Policy<C>
  readonly context: C
  readonly credentials: ReadonlyArray<Credential>
}

export class EgressProxy extends Context.Service<
  EgressProxy,
  {
    readonly authority: string
    admit<C>(admission: Admission<C>): Effect.Effect<string, SandboxError, Scope.Scope>
  }
>()("tether/sandbox/EgressProxy") {
  static readonly ward = Layer.effect(
    EgressProxy,
    Effect.gen(function* () {
      const ward = yield* Ward

      return EgressProxy.of({
        authority: ward.authority,
        admit: (admission) =>
          Effect.mapError(
            ward.admit(admission),
            (error: WardError) =>
              new SandboxError({ action: `admit ${admission.box} to the egress proxy`, detail: error.message })
          )
      })
    })
  )
}
