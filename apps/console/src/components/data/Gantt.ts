import * as stylex from "@stylexjs/stylex"
import type { Html, HtmlBuilder } from "foldkit/html"
import { sx, sxv } from "../../theme/sx.ts"
import { colors, shape } from "../../theme/tokens.stylex.ts"

export type GanttTone = "activity" | "agent" | "model" | "tool" | "wait" | "child"

export type GanttStatus = "running" | "done" | "failed" | "waiting"

export type GanttRow<M> = {
  readonly key: string
  readonly depth: number
  readonly tone: GanttTone
  readonly status: GanttStatus
  readonly left: number
  readonly width: number
  readonly label: string
  readonly note: string
  readonly retries: number
  readonly labelLeft: boolean
  readonly labelInside?: boolean
  readonly title: string
  readonly onSelect: M
  readonly toggle?: { readonly expanded: boolean; readonly count: number; readonly onToggle: M }
  readonly detail?: ReadonlyArray<Html>
}

export type GanttLine = { readonly key: string; readonly left: number; readonly label: string }

export type GanttBand = {
  readonly key: string
  readonly left: number
  readonly width: number
  readonly label: string
  readonly tone: "outage" | "idle"
}

export type GanttPoint = {
  readonly key: string
  readonly left: number
  readonly kind: "signal" | "timer" | "note"
  readonly label: string
  readonly title: string
}

export type GanttProps<M> = {
  readonly run: { readonly status: GanttStatus; readonly width: number; readonly label: string }
  readonly rows: ReadonlyArray<GanttRow<M>>
  readonly lines: ReadonlyArray<GanttLine>
  readonly bands: ReadonlyArray<GanttBand>
  readonly points: ReadonlyArray<GanttPoint>
  readonly startLabel: string
  readonly endLabel: string
}

const tones = {
  activity: colors.done,
  agent: colors.agent,
  model: "#7C5CDB",
  tool: "#0F8A8A",
  wait: colors.waiting,
  child: colors.done
}

const styles = stylex.create({
  frame: {
    backgroundColor: colors.surface,
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: colors.line,
    borderRadius: shape.radius,
    padding: "38px 22px 12px"
  },
  plot: {
    position: "relative",
    borderLeftWidth: "2px",
    borderLeftStyle: "solid",
    borderLeftColor: colors.ink,
    borderRightWidth: "2px",
    borderRightStyle: "solid",
    borderRightColor: colors.ink,
    paddingBlock: "6px 10px"
  },
  line: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "var(--left)",
    width: "1px",
    backgroundColor: colors.line,
    pointerEvents: "none"
  },
  band: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "var(--left)",
    width: "var(--width)",
    zIndex: 1,
    pointerEvents: "none",
    display: "flex",
    justifyContent: "center"
  },
  outage: {
    backgroundImage: `repeating-linear-gradient(135deg, rgba(214, 59, 59, 0.14) 0 6px, rgba(214, 59, 59, 0.06) 6px 12px)`,
    borderLeftWidth: "2px",
    borderLeftStyle: "solid",
    borderLeftColor: colors.failed,
    borderRightWidth: "2px",
    borderRightStyle: "solid",
    borderRightColor: colors.failed
  },
  idle: {
    backgroundImage: `repeating-linear-gradient(135deg, ${colors.sunken} 0 6px, #FAFBFC 6px 12px)`,
    borderLeftWidth: "1px",
    borderLeftStyle: "dashed",
    borderLeftColor: "#C9D1DC",
    borderRightWidth: "1px",
    borderRightStyle: "dashed",
    borderRightColor: "#C9D1DC"
  },
  bandLabel: {
    position: "absolute",
    top: "-26px",
    fontSize: "11px",
    fontWeight: 650,
    whiteSpace: "nowrap",
    padding: "1px 6px",
    borderRadius: shape.radiusPill,
    backgroundColor: colors.surface
  },
  outageLabel: { color: colors.failed, borderWidth: "1px", borderStyle: "solid", borderColor: colors.failed },
  idleLabel: { color: colors.inkSoft, borderWidth: "1px", borderStyle: "dashed", borderColor: "#C9D1DC" },
  row: { position: "relative", height: "26px", zIndex: 2 },
  child: { height: "22px", backgroundColor: "rgba(30, 123, 214, 0.04)" },
  bar: {
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    left: "var(--left)",
    width: "var(--width)",
    minWidth: "6px",
    height: "12px",
    borderRadius: "3px",
    backgroundColor: "var(--tone)",
    cursor: "pointer",
    boxShadow: { default: "none", ":hover": `0 0 0 3px ${colors.accentSoft}` }
  },
  thin: { height: "8px" },
  failed: { backgroundColor: colors.failed },
  retried: { backgroundImage: `linear-gradient(90deg, rgba(214, 59, 59, 0.85) 0%, var(--tone) 55%)` },
  running: {
    backgroundImage:
      "repeating-linear-gradient(90deg, var(--tone) 0 8px, color-mix(in srgb, var(--tone) 35%, white) 8px 16px)",
    backgroundSize: "32px 12px",
    animationName: "tether-march",
    animationDuration: "0.8s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite"
  },
  dashed: {
    height: "4px",
    backgroundColor: "transparent",
    backgroundImage: "repeating-linear-gradient(90deg, var(--tone) 0 7px, transparent 7px 12px)",
    backgroundSize: "24px 4px"
  },
  pending: {
    animationName: "tether-march",
    animationDuration: "1.2s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite"
  },
  cap: {
    position: "absolute",
    top: "50%",
    width: "12px",
    height: "12px",
    borderRadius: "3px",
    transform: "translate(-50%, -50%)",
    borderWidth: "2px",
    borderStyle: "solid",
    borderColor: "var(--tone)",
    backgroundColor: colors.surface,
    pointerEvents: "none"
  },
  capEnd: { backgroundColor: "var(--tone)" },
  capFailed: { borderColor: colors.failed, backgroundColor: colors.failed },
  label: {
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    whiteSpace: "nowrap",
    fontSize: "12.5px",
    color: colors.ink,
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    cursor: "pointer",
    backgroundColor: "rgba(255, 255, 255, 0.85)",
    paddingInline: "3px",
    borderRadius: "3px"
  },
  labelRight: { left: "calc(var(--left) + var(--width) + 10px)" },
  labelLeft: { right: "calc(100% - var(--left) + 10px)" },
  labelInside: {
    left: "calc(var(--left) + 18px)",
    backgroundColor: "rgba(255, 255, 255, 0.92)",
    boxShadow: "0 1px 2px rgba(21, 27, 38, 0.12)"
  },
  note: { color: colors.inkFaint, fontSize: "11.5px" },
  retry: { color: colors.failed, fontWeight: 650, fontSize: "11.5px" },
  toggle: {
    appearance: "none",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: shape.radiusPill,
    fontSize: "11px",
    padding: "0 7px",
    color: colors.agent,
    fontWeight: 650,
    cursor: "pointer",
    fontFamily: shape.font
  },
  runRow: { position: "relative", height: "22px", marginBottom: "6px", zIndex: 2 },
  runBar: {
    position: "absolute",
    top: "5px",
    left: 0,
    width: "var(--width)",
    height: "12px",
    borderRadius: "2px",
    backgroundColor: colors.done
  },
  runRunning: {
    backgroundColor: "transparent",
    backgroundImage: `repeating-linear-gradient(90deg, ${colors.accent} 0 3px, transparent 3px 6px)`
  },
  runWaiting: {
    backgroundColor: "transparent",
    backgroundImage: `repeating-linear-gradient(90deg, ${colors.waiting} 0 3px, transparent 3px 6px)`
  },
  runFailed: { backgroundColor: colors.failed },
  point: {
    position: "absolute",
    top: "3px",
    left: "var(--left)",
    width: "12px",
    height: "12px",
    transform: "translateX(-50%) rotate(45deg)",
    borderRadius: "2px",
    borderWidth: "2px",
    borderStyle: "solid",
    borderColor: colors.surface,
    zIndex: 3
  },
  signal: { backgroundColor: "#E64980" },
  timer: { backgroundColor: colors.waiting },
  noteDot: { backgroundColor: colors.accent },
  pointLine: {
    position: "absolute",
    top: "22px",
    bottom: 0,
    left: "var(--left)",
    borderLeftWidth: "1px",
    borderLeftStyle: "dotted",
    zIndex: 1,
    pointerEvents: "none"
  },
  signalLine: { borderLeftColor: "#E64980" },
  timerLine: { borderLeftColor: colors.waiting },
  noteLine: { borderLeftColor: colors.accent },
  axis: { position: "relative", height: "34px", marginTop: "6px", fontSize: "11px", color: colors.inkFaint },
  tick: { position: "absolute", top: "14px", left: "var(--left)", transform: "translateX(-50%)", whiteSpace: "nowrap" },
  edge: {
    position: "absolute",
    top: 0,
    fontSize: "11px",
    color: colors.inkSoft,
    fontFamily: shape.mono,
    whiteSpace: "nowrap"
  },
  edgeEnd: { right: 0 },
  detail: {
    position: "relative",
    zIndex: 2,
    margin: "2px 0 8px",
    padding: "10px 12px",
    backgroundColor: colors.sunken,
    borderRadius: shape.radiusSmall
  }
})

const pct = (fraction: number) => `${(fraction * 100).toFixed(3)}%`

const barStyles = <M>(row: GanttRow<M>) => {
  if (row.tone === "wait") return [styles.dashed, row.status === "waiting" && styles.pending]
  if (row.status === "failed") return [styles.failed]
  if (row.status === "running") return [styles.running]
  return [row.retries > 1 && styles.retried, row.depth > 0 && styles.thin]
}

const capEnd = <M>(row: GanttRow<M>) => row.status === "done" || row.status === "failed"

const Row = <M>(h: HtmlBuilder<M>, row: GanttRow<M>): ReadonlyArray<Html> => [
  h.div(
    [
      ...sxv(
        h,
        { "--left": pct(row.left), "--width": pct(row.width), "--tone": tones[row.tone] },
        styles.row,
        row.depth > 0 && styles.child
      ),
      h.Title(row.title)
    ],
    [
      h.div([...sx(h, styles.bar, ...barStyles(row)), h.OnClick(row.onSelect)], []),
      ...(row.tone === "wait" || row.depth > 0 ? [] : [h.span([...sxv(h, { left: pct(row.left) }, styles.cap)], [])]),
      ...(capEnd(row) && row.tone !== "wait" && row.depth === 0
        ? [
            h.span(
              sxv(
                h,
                { left: pct(row.left + row.width) },
                styles.cap,
                styles.capEnd,
                row.status === "failed" && styles.capFailed
              ),
              []
            )
          ]
        : []),
      h.span(
        [
          ...sx(
            h,
            styles.label,
            row.labelInside === true ? styles.labelInside : row.labelLeft ? styles.labelLeft : styles.labelRight
          ),
          h.OnClick(row.onSelect)
        ],
        [
          ...(row.retries > 1 ? [h.span(sx(h, styles.retry), [`↻ ${row.retries} ·`])] : []),
          row.label,
          ...(row.note === "" ? [] : [h.span(sx(h, styles.note), [row.note])]),
          ...(row.toggle === undefined
            ? []
            : [
                h.button(
                  [
                    ...sx(h, styles.toggle),
                    h.Type("button"),
                    h.AriaExpanded(row.toggle.expanded),
                    h.OnClick(row.toggle.onToggle)
                  ],
                  [`${row.toggle.expanded ? "▾" : "▸"} ${row.toggle.count} steps`]
                )
              ])
        ]
      )
    ]
  ),
  ...(row.detail === undefined ? [] : [h.div(sx(h, styles.detail), row.detail)])
]

export const Gantt = <M>(h: HtmlBuilder<M>, props: GanttProps<M>): Html =>
  h.div(
    [...sx(h, styles.frame), h.Role("figure"), h.AriaLabel("Run timeline")],
    [
      h.div(sx(h, styles.plot), [
        ...props.lines.map((line) => h.div([...sxv(h, { "--left": pct(line.left) }, styles.line)], [])),
        ...props.bands.map((band) =>
          h.div(
            [
              ...sxv(
                h,
                { "--left": pct(band.left), "--width": pct(band.width) },
                styles.band,
                band.tone === "outage" ? styles.outage : styles.idle
              ),
              h.Title(band.label)
            ],
            [
              h.span(sx(h, styles.bandLabel, band.tone === "outage" ? styles.outageLabel : styles.idleLabel), [
                band.label
              ])
            ]
          )
        ),
        ...props.points.map((point) =>
          h.div(
            [
              ...sxv(
                h,
                { "--left": pct(point.left) },
                styles.pointLine,
                point.kind === "signal"
                  ? styles.signalLine
                  : point.kind === "timer"
                    ? styles.timerLine
                    : styles.noteLine
              )
            ],
            []
          )
        ),
        h.div(
          [...sxv(h, { "--width": pct(props.run.width) }, styles.runRow), h.Title(props.run.label)],
          [
            h.div(
              sx(
                h,
                styles.runBar,
                props.run.status === "running" && styles.runRunning,
                props.run.status === "waiting" && styles.runWaiting,
                props.run.status === "failed" && styles.runFailed
              ),
              []
            ),
            ...props.points.map((point) =>
              h.span(
                [
                  ...sxv(
                    h,
                    { "--left": pct(point.left) },
                    styles.point,
                    point.kind === "signal" ? styles.signal : point.kind === "timer" ? styles.timer : styles.noteDot
                  ),
                  h.Title(point.title)
                ],
                []
              )
            )
          ]
        ),
        ...props.rows.flatMap((row) => Row(h, row))
      ]),
      h.div(sx(h, styles.axis), [
        h.span(sx(h, styles.edge), [props.startLabel]),
        h.span(sx(h, styles.edge, styles.edgeEnd), [props.endLabel]),
        ...props.lines.map((line) => h.span(sxv(h, { "--left": pct(line.left) }, styles.tick), [line.label]))
      ])
    ]
  )
