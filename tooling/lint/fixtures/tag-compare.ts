type State = { readonly kind: "Idle" } | { readonly kind: "Running"; readonly since: number }
export const running = <S extends { readonly _tag: string }>(state: S): S | undefined => (state._tag === "Running" ? state : undefined)
export const sinceOf = (state: State) => (state.kind === "Running" ? state.since : 0)
