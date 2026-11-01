import * as stylex from "@stylexjs/stylex"
import type { Html, HtmlBuilder } from "foldkit/html"
import { sx } from "../../theme/sx.ts"
import { colors, shape } from "../../theme/tokens.stylex.ts"

export type State = "running" | "waiting" | "done" | "failed"

const styles = stylex.create({
  pill: {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    fontSize: "12px",
    fontWeight: 650,
    padding: "1px 9px",
    borderRadius: shape.radiusPill,
    textTransform: "capitalize",
    whiteSpace: "nowrap",
    fontFamily: shape.font
  },
  dot: { width: "7px", height: "7px", borderRadius: "50%", backgroundColor: "currentColor", display: "inline-block" },
  pulsing: { animationName: "tether-pulse", animationDuration: "1.2s", animationIterationCount: "infinite" },
  running: { color: colors.running, backgroundColor: colors.runningSoft },
  waiting: { color: colors.waiting, backgroundColor: colors.waitingSoft },
  done: { color: colors.done, backgroundColor: colors.doneSoft },
  failed: { color: colors.failed, backgroundColor: colors.failedSoft },
  badge: {
    display: "inline-block",
    fontSize: "11.5px",
    fontWeight: 550,
    padding: "0 7px",
    borderRadius: shape.radiusPill,
    whiteSpace: "nowrap",
    fontFamily: shape.font
  },
  neutral: { color: colors.accent, backgroundColor: colors.accentSoft },
  alarm: { color: colors.failed, backgroundColor: colors.failedSoft },
  ok: { color: colors.done, backgroundColor: colors.doneSoft },
  warn: { color: colors.waiting, backgroundColor: colors.waitingSoft },
  signal: { color: "#C2255C", backgroundColor: "#FDEAF1" },
  quiet: { color: colors.inkSoft, backgroundColor: colors.sunken },
  live: {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    backgroundColor: colors.done,
    display: "inline-block",
    animationName: "tether-pulse",
    animationDuration: "2s",
    animationIterationCount: "infinite"
  },
  paused: { backgroundColor: colors.inkFaint, animationName: "none" },
  mono: { fontFamily: shape.mono, fontSize: "12px", color: colors.inkSoft },
  muted: { color: colors.inkSoft, fontSize: shape.textSmall }
})

export const StatusPill = <M>(h: HtmlBuilder<M>, props: { readonly state: State }): Html =>
  h.span(sx(h, styles.pill, styles[props.state]), [
    h.span(sx(h, styles.dot, props.state === "running" && styles.pulsing), []),
    props.state
  ])

export type BadgeTone = "neutral" | "alarm" | "ok" | "warn" | "signal" | "quiet"

const badgeTones = {
  neutral: styles.neutral,
  alarm: styles.alarm,
  ok: styles.ok,
  warn: styles.warn,
  signal: styles.signal,
  quiet: styles.quiet
}

export const Badge = <M>(h: HtmlBuilder<M>, props: { readonly text: string; readonly tone?: BadgeTone }): Html =>
  h.span(sx(h, styles.badge, badgeTones[props.tone ?? "neutral"]), [props.text])

export const LiveDot = <M>(h: HtmlBuilder<M>, props: { readonly paused: boolean }): Html =>
  h.span([...sx(h, styles.live, props.paused && styles.paused), h.AriaLabel(props.paused ? "paused" : "live")], [])

export const Mono = <M>(h: HtmlBuilder<M>, props: { readonly text: string }): Html =>
  h.span(sx(h, styles.mono), [props.text])

export const Muted = <M>(h: HtmlBuilder<M>, props: { readonly children: ReadonlyArray<Html | string> }): Html =>
  h.span(sx(h, styles.muted), props.children)
