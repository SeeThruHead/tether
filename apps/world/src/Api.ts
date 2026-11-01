import { Layer } from "effect"
import { Apis } from "./Apis.ts"
import { HelpCenter } from "./HelpCenter.ts"
import { Page } from "./Page.ts"
import { Scenarios } from "./Scenarios.ts"

export { initial as initialState, State, World } from "./World.ts"

export const routes = (target: { readonly tether: string; readonly secret: string }) =>
  Layer.mergeAll(Apis, HelpCenter, Page, Scenarios(target))
