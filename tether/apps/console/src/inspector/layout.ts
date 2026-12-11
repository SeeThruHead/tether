import {
  type GanttBand,
  type GanttLine,
  type GanttPoint,
  type GanttProps,
  type GanttRow,
  type GanttSegment,
  type GanttStatus,
  clock,
  duration
} from "@effect-workflow/ui"
import { Array as Arr, Option } from "effect"
import type { Html } from "foldkit/html"
import type { Execution, Group } from "./model.ts"

type Span = { readonly start: number; readonly end: number }

export type Segment = Span & { readonly idle: boolean }

const merge = (all: ReadonlyArray<Span>, span: Span): ReadonlyArray<Span> => {
  const last = all.at(-1)

  if (last === undefined || span.start > last.end) return [...all, span]

  return [...all.slice(0, -1), { start: last.start, end: Math.max(last.end, span.end) }]
}

const endOf = (group: Group, now: number) => group.end ?? now

export const segmentsOf = (groups: ReadonlyArray<Group>, start: number, end: number): ReadonlyArray<Segment> => {
  const idleOver = Math.max(30_000, (end - start) * 0.05)

  const busy = groups
    .filter((group) => group.kind !== "wait")
    .map((group) => ({
      start: Math.max(start, group.start),
      end: Math.min(end, Math.max(endOf(group, end), group.start + 1))
    }))
    .toSorted((a, b) => a.start - b.start)
    .reduce<ReadonlyArray<Span>>(merge, [])

  const points = [start, ...busy.flatMap((span) => [span.start, span.end]), end]

  return Arr.zip(points.slice(0, -1), points.slice(1))
    .map(([from, to]) => ({ start: from, end: to }))
    .filter((pair) => pair.end > pair.start)
    .map((pair) => ({
      ...pair,
      idle: !busy.some((span) => span.start <= pair.start && span.end >= pair.end) && pair.end - pair.start > idleOver
    }))
}

const idleWidth = 0.05

const spaced =
  <T extends { readonly left: number }>(gap: number) =>
  (kept: ReadonlyArray<T>, item: T): ReadonlyArray<T> =>
    Option.match(Arr.last(kept), {
      onNone: () => [item],
      onSome: (last) => (item.left - last.left > gap ? [...kept, item] : kept)
    })

export const scaleOf = (parts: ReadonlyArray<Segment>, hideIdle: boolean) => {
  const weights = parts.map((part) => (hideIdle && part.idle ? 0 : part.end - part.start))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const idleCount = hideIdle ? parts.filter((part) => part.idle).length : 0
  const share = Math.max(0.3, 1 - idleCount * idleWidth)

  const widths = parts.map((part) =>
    hideIdle && part.idle ? idleWidth : ((part.end - part.start) / Math.max(total, 1)) * share
  )

  const offsets = Arr.scan(widths, 0, (sum, width) => sum + width)
  const slots = Arr.zipWith(Arr.zip(parts, widths), offsets, ([part, width], offset) => ({ ...part, width, offset }))
  const lowest = Math.min(...parts.map((part) => part.start))

  return (at: number): number => {
    const slot = slots.find((candidate) => at >= candidate.start && at <= candidate.end)

    if (slot === undefined) return at <= lowest ? 0 : 1
    const within = slot.end === slot.start ? 0 : (at - slot.start) / (slot.end - slot.start)

    return slot.offset + within * slot.width
  }
}

const steps = [
  1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000,
  7_200_000, 21_600_000, 43_200_000, 86_400_000
]

const relative = (ms: number): string => {
  const days = Math.floor(ms / 86_400_000)
  const hours = Math.floor((ms % 86_400_000) / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)

  const parts = [
    days > 0 ? `${days}d` : "",
    hours > 0 ? `${hours}h` : "",
    minutes > 0 ? `${minutes}m` : "",
    seconds > 0 && days === 0 ? `${seconds}s` : ""
  ]

  return `+${parts
    .filter((part) => part !== "")
    .slice(0, 2)
    .join(" ")}`
}

const linesOf = (
  parts: ReadonlyArray<Segment>,
  start: number,
  x: (at: number) => number,
  hideIdle: boolean
): ReadonlyArray<GanttLine> => {
  const visible = parts.filter((part) => !(hideIdle && part.idle))
  const shown = visible.reduce((sum, part) => sum + (part.end - part.start), 0)
  const step = steps.find((candidate) => shown / candidate <= 10) ?? 86_400_000

  return visible
    .flatMap((part) => {
      const first = Math.ceil((part.start - start) / step) * step
      const count = Math.max(0, Math.floor((part.end - start - first) / step) + 1)

      return Array.from({ length: count }, (_, index) => first + index * step).filter((offset) => offset > 0)
    })
    .map((offset) => ({ key: `line ${offset}`, left: x(start + offset), label: relative(offset) }))
    .filter((line) => line.left < 0.97)
    .reduce(spaced<GanttLine>(0.045), [])
}

export type LayoutOptions<M> = {
  readonly now: number
  readonly hideIdle: boolean
  readonly newestFirst: boolean
  readonly expanded: ReadonlyArray<string>
  readonly selected: string | null
  readonly onSelect: (id: string) => M
  readonly onToggle: (id: string) => M
  readonly detail: (group: Group) => ReadonlyArray<Html>
}

const note = (group: Group, end: number): string => {
  if (group.status === "running") return `${duration(end - group.start)} · running`

  if (group.status === "waiting") return `${duration(end - group.start)} · waiting`

  return duration(endOf(group, end) - group.start)
}

const runStatus = (execution: Execution): GanttStatus => (execution.status === "waiting" ? "waiting" : execution.status)

export const layout = <M>(execution: Execution, options: LayoutOptions<M>): GanttProps<M> => {
  const groupEnds = execution.groups.map((group) => group.end ?? options.now)
  const start = Math.min(execution.start, ...execution.groups.map((group) => group.start))
  const end = Math.max(execution.end ?? options.now, start + 1, ...groupEnds)
  const parts = segmentsOf(execution.groups, start, end)
  const x = scaleOf(parts, options.hideIdle)

  const rowOf = (group: Group, depth: number): GanttRow<M> => {
    const left = x(group.start)
    const width = Math.max(depth > 0 ? 0.003 : 0.005, x(endOf(group, end)) - left)
    const expanded = options.expanded.includes(group.id)

    return {
      key: group.id,
      depth,
      tone: group.kind === "timer" ? "wait" : group.kind,
      status: group.status,
      left,
      width,
      label: group.name,
      note: note(group, end),
      retries: Math.max(group.attempts, group.tries.length),
      labelLeft: left + width > 0.78,
      labelInside: left + width > 0.78 && left < 0.3,
      title: `${group.name} · ${group.detail}`,
      segments: attemptSegments(group),
      onSelect: options.onSelect(group.id),
      ...(group.children.length === 0
        ? {}
        : { toggle: { expanded, count: group.children.length, onToggle: options.onToggle(group.id) } }),
      ...(options.selected === group.id && !(expanded && group.children.length > 0)
        ? { detail: options.detail(group) }
        : {})
    }
  }

  const attemptSegments = (group: Group): ReadonlyArray<GanttSegment> =>
    group.tries.length < 2
      ? []
      : group.tries.flatMap((attempt, index) => {
          const left = x(attempt.start)
          const next = group.tries[index + 1]
          const finish = attempt.end ?? next?.start ?? end

          return [
            {
              key: `${group.id} try ${attempt.n}`,
              left,
              width: Math.max(0.003, x(finish) - left),
              kind: attempt.status,
              title: `attempt ${attempt.n}: ${attempt.status}, ${duration(finish - attempt.start)}`
            },
            ...(next === undefined || attempt.end === null
              ? []
              : [
                  {
                    key: `${group.id} wait ${attempt.n}`,
                    left: x(attempt.end),
                    width: Math.max(0.002, x(next.start) - x(attempt.end)),
                    kind: "gap" as const,
                    title: `waited ${duration(next.start - attempt.end)} before attempt ${next.n}`
                  }
                ])
          ]
        })

  const withDetail = (row: GanttRow<M>, group: Group): GanttRow<M> => ({ ...row, detail: options.detail(group) })

  const ordered = options.newestFirst ? execution.groups.toReversed() : execution.groups

  const rows = ordered.flatMap((group) => {
    const own = rowOf(group, 0)

    if (!options.expanded.includes(group.id)) return [own]
    const children = group.children.map((child) => rowOf(child, 1))
    const placed = options.newestFirst ? children.toReversed() : children
    const last = placed.at(-1)

    return options.selected === group.id && last !== undefined
      ? [own, ...placed.slice(0, -1), withDetail(last, group)]
      : [own, ...placed]
  })

  const bands: ReadonlyArray<GanttBand> = [
    ...execution.outages.map((outage) => ({
      key: outage.id,
      left: x(outage.from),
      width: Math.max(0.004, x(outage.to ?? end) - x(outage.from)),
      label: `${outage.label} · ${duration((outage.to ?? end) - outage.from)} down`,
      tone: "outage" as const
    })),
    ...(options.hideIdle
      ? parts
          .filter((part) => part.idle)
          .map((part, index) => ({
            key: `idle ${index}`,
            left: x(part.start),
            width: x(part.end) - x(part.start),
            label: `idle ${duration(part.end - part.start)}`,
            tone: "idle" as const
          }))
          .reduce(spaced<GanttBand>(0.08), [])
      : [])
  ]

  const points: ReadonlyArray<GanttPoint> = execution.points.map((point) => ({
    key: point.id,
    left: x(point.at),
    kind: point.kind,
    label: point.label,
    title: `${clock(point.at)} ${point.label}: ${point.detail}`
  }))

  return {
    run: { status: runStatus(execution), width: 1, label: `${execution.type} ${execution.status}` },
    rows,
    lines: linesOf(parts, start, x, options.hideIdle),
    bands,
    points,
    startLabel: clock(start),
    endLabel: execution.end === null ? "now" : clock(end)
  }
}
