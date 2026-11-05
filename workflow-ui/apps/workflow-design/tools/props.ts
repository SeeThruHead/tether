import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const continues = (line: string): boolean => /^\s/.test(line) || /^[})\]|&]/.test(line)

const typeAt = (lines: ReadonlyArray<string>, start: number): string => {
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => !continues(line))
  return lines.slice(start, start + 1 + (end === -1 ? rest.length : end)).join("\n")
}

const signatureAt = (lines: ReadonlyArray<string>, start: number): string => {
  const window = lines.slice(start, start + 10)
  const arrow = window.findIndex((line) => line.includes("): Html =>") || line.includes("=> {") || line.includes("=>"))
  if (arrow === -1) return (lines[start] ?? "").split(" = ")[0] ?? ""
  return window
    .slice(0, arrow + 1)
    .map((line, index) => (index === arrow ? line.slice(0, line.indexOf("=>") + 2) : line))
    .join("\n")
}

const exportsOf = (source: string): string => {
  const lines = source.split("\n")
  return lines
    .flatMap((line, index) => {
      if (line.startsWith("export type ")) return [typeAt(lines, index)]
      if (line.startsWith("export const ") && /^export const [A-Z]/.test(line)) return [signatureAt(lines, index)]
      return []
    })
    .join("\n\n")
}

const root = join(import.meta.dirname, "../../../packages/ui/src")
const files = readdirSync(join(root, "workflow"))
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".stories.ts"))
  .map((name) => `workflow/${name}`)
const pairs = files.map((file) => [file, exportsOf(readFileSync(join(root, file), "utf8"))] as const)
writeFileSync(join(import.meta.dirname, "../src/props.json"), `${JSON.stringify(Object.fromEntries(pairs), null, 2)}\n`)
console.log(`${pairs.length} files`)
