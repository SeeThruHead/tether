import { Array, String } from "effect"

export const sections = ["issue_title", "issue_body", "change_request", "review_feedback"] as const

export type Section = (typeof sections)[number]

const boundary = new RegExp(`</?(?:${Array.join(sections, "|")})\\b[^>]*>`, "gi")

const stripped = (text: string): string => {
  const once = String.replaceAll(boundary, "")(text)

  return once === text ? text : stripped(once)
}

export const fenced = (section: Section, text: string): string =>
  `<${section}>\n${String.trim(stripped(text))}\n</${section}>`
