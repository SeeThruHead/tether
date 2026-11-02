import * as stylex from "@stylexjs/stylex"
import type { AttemptView, FailureView } from "@tether/api"
import type { Html, HtmlBuilder } from "foldkit/html"
import { clock, duration, json } from "../../lib/view.ts"
import { sx } from "../../theme/sx.ts"
import { colors, shape } from "../../theme/tokens.stylex.ts"
import { Disclosure } from "../layout/Disclosure.ts"
import { CodeBlock } from "./CodeBlock.ts"
import { Badge, type BadgeTone, Mono, Muted } from "./Labels.ts"

const styles = stylex.create({
  list: {
    listStyle: "none",
    padding: 0,
    margin: 0,
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: colors.line,
    borderRadius: shape.radiusSmall,
    overflow: "hidden"
  },
  attempt: {
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    padding: "8px 10px",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colors.line
  },
  head: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: shape.textSmall },
  number: { fontWeight: 700 },
  wait: {
    padding: "3px 10px",
    fontSize: shape.textSmall,
    color: colors.waiting,
    backgroundColor: colors.waitingSoft,
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colors.line
  }
})

const reasons: Readonly<Record<AttemptView["reason"], string>> = {
  first: "first try",
  retry: "retry",
  restart: "after a restart"
}

const statuses: Readonly<Record<AttemptView["status"], { readonly text: string; readonly tone: BadgeTone }>> = {
  running: { text: "running", tone: "signal" },
  done: { text: "done", tone: "ok" },
  accepted: { text: "failed, run carried on", tone: "warn" },
  failed: { text: "failed", tone: "alarm" },
  interrupted: { text: "interrupted", tone: "alarm" }
}

const kinds: Readonly<Record<FailureView["kind"], string>> = {
  failure: "failure",
  defect: "defect, a bug",
  interrupt: "interrupt"
}

const pretty = (text: string | null): string => JSON.stringify(json(text), null, 2)

const failureView = <M>(h: HtmlBuilder<M>, failure: FailureView): ReadonlyArray<Html> => [
  CodeBlock(h, { text: `${failure.tag} (${kinds[failure.kind]}): ${failure.message}`, tone: "error" }),
  ...(failure.detail === null ? [] : [CodeBlock(h, { text: JSON.stringify(failure.detail, null, 2) })]),
  ...(failure.stack === null
    ? []
    : [Disclosure(h, { summary: ["Stack trace"], children: [CodeBlock(h, { text: failure.stack })] })])
]

const tookFor = (attempt: AttemptView, now: number): string => {
  if (attempt.endedAt !== null) return duration(attempt.endedAt - attempt.startedAt)
  if (attempt.status === "running") return duration(now - attempt.startedAt)
  return "never finished"
}

const attemptView = <M>(h: HtmlBuilder<M>, attempt: AttemptView, now: number): Html =>
  h.li(sx(h, styles.attempt), [
    h.div(sx(h, styles.head), [
      h.span(sx(h, styles.number), [`#${attempt.n}`]),
      Muted(h, { children: [reasons[attempt.reason]] }),
      Badge(h, statuses[attempt.status]),
      Mono(h, { text: clock(attempt.startedAt) }),
      Muted(h, { children: [tookFor(attempt, now), ` · boot ${attempt.boot}`] })
    ]),
    ...(attempt.failure === null ? [] : failureView(h, attempt.failure)),
    ...(attempt.output === null
      ? []
      : [Disclosure(h, { summary: ["Output"], children: [CodeBlock(h, { text: pretty(attempt.output) })] })]),
    ...(attempt.input === null
      ? []
      : [Disclosure(h, { summary: ["Input"], children: [CodeBlock(h, { text: pretty(attempt.input) })] })])
  ])

const waitView = <M>(h: HtmlBuilder<M>, attempt: AttemptView, next: AttemptView | undefined): ReadonlyArray<Html> =>
  next === undefined || attempt.endedAt === null
    ? []
    : [h.li(sx(h, styles.wait), [`waited ${duration(next.startedAt - attempt.endedAt)} before #${next.n}`])]

export const AttemptList = <M>(
  h: HtmlBuilder<M>,
  props: { readonly step: string; readonly attempts: ReadonlyArray<AttemptView>; readonly now: number }
): Html =>
  h.ol(
    [...sx(h, styles.list), h.AriaLabel(`Attempts of ${props.step}`)],
    props.attempts.flatMap((attempt, index) => [
      attemptView(h, attempt, props.now),
      ...waitView(h, attempt, props.attempts[index + 1])
    ])
  )
