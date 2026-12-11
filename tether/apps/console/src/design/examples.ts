import { pipe, Predicate, String } from "effect"
import * as components from "../components/Components.stories.ts"
import * as pages from "../pages/Pages.stories.ts"
import type { Story } from "../stories/mount.ts"

const kebab = (name: string): string => pipe(name, String.replaceAll(/([a-z0-9])([A-Z])/g, "$1-$2"), String.toLowerCase)

const isStory = (value: object): value is Story =>
  Predicate.hasProperty(value, "render") && Predicate.isFunction(value.render)

const storiesOf = (module: Readonly<Record<string, object>>): ReadonlyArray<readonly [string, Story["render"]]> =>
  Object.entries(module).flatMap(([name, value]) => (isStory(value) ? [[kebab(name), value.render] as const] : []))

const examples: ReadonlyMap<string, Story["render"]> = new Map([...storiesOf(components), ...storiesOf(pages)])

export const names = (): ReadonlyArray<string> => [...examples.keys()]

export const mount = (name: string, element: HTMLElement): (() => void) => {
  const render = examples.get(name)
  element.replaceChildren(render === undefined ? document.createTextNode(`No example called ${name}`) : render())

  return () => element.replaceChildren()
}
