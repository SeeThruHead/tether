export const create = <Styles>(styles: Styles): Styles => styles

export const defineVars = <Vars>(vars: Vars): Vars => vars

export const props = (): { readonly className?: string; readonly style?: Readonly<Record<string, string>> } => ({})
