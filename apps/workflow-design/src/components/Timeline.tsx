import React, { type CSSProperties, useState } from "react"
import type { Attempt, Group, Outcome } from "../data/model"
import { AttemptList } from "./Attempts"
import { Chip, Payload, StatusBadge } from "./Basics"
import { clock, duration } from "./format"
import s from "./wf.module.css"

type Range = { readonly start: number; readonly end: number }
type Boot = { readonly id: string; readonly from: number; readonly to: number | null }

const kindGlyph: Readonly<Record<Group["kind"], string>> = {
  activity: "▸",
  clock: "◷",
  deferred: "◇",
  child: "⧉",
  compensation: "↺",
  agent: "✦",
  queue: "☰"
}

const outcomeColour = (outcome: Outcome, kind: Group["kind"]): string => {
  if (outcome._tag === "failure") return "var(--wf-failed)"
  if (outcome._tag === "interrupted") return "var(--wf-interrupted)"
  if (outcome._tag === "accepted") return "var(--wf-accepted)"
  if (outcome._tag === "pending") return "var(--wf-running)"
  if (kind === "compensation") return "var(--wf-compensating)"
  if (kind === "agent") return "var(--wf-agent)"
  return "var(--wf-done)"
}

const place = (range: Range, from: number, to: number): CSSProperties => {
  const span = range.end - range.start
  const left = ((from - range.start) / span) * 100
  const width = Math.max(((to - from) / span) * 100, 0.25)
  return { left: `${left}%`, width: `${width}%` }
}

const attemptSegments = (group: Group, attempt: Attempt, next: Attempt | undefined, range: Range, now: number) => {
  const started = attempt.startedAt ?? now
  const ended = attempt.endedAt ?? now
  const backoffTo = next?.scheduledAt ?? attempt.nextRetryAt
  return [
    ...(attempt.startedAt !== null && attempt.startedAt - attempt.scheduledAt > 300
      ? [<div key={`q${attempt.n}`} className={`${s.segment} ${s.segQueued}`} style={place(range, attempt.scheduledAt, attempt.startedAt)} title={`attempt ${attempt.n} waited ${duration(attempt.startedAt - attempt.scheduledAt)} for a process`} />]
      : []),
    <div
      key={`a${attempt.n}`}
      className={`${s.segment} ${attempt.endedAt === null ? s.segPending : ""}`}
      style={{ ...place(range, started, ended), background: outcomeColour(attempt.outcome, group.kind) }}
      title={`attempt ${attempt.n} (${attempt.reason}), ${duration(ended - started)}, boot ${attempt.boot}`}
    />,
    ...(group.attempts.length > 1 ? [<span key={`n${attempt.n}`} className={s.attemptMark} style={{ left: place(range, started, ended).left }}>{attempt.n}</span>] : []),
    ...(backoffTo !== undefined && attempt.endedAt !== null
      ? [<div key={`b${attempt.n}`} className={`${s.segment} ${s.segBackoff}`} style={place(range, attempt.endedAt, backoffTo)} title={`waited ${duration(backoffTo - attempt.endedAt)} before attempt ${attempt.n + 1}`} />]
      : [])
  ]
}

const laneSegments = (group: Group, range: Range, now: number) => {
  if (group.kind === "clock" || group.kind === "deferred")
    return [
      <div
        key="wait"
        className={`${s.segment} ${group.end === null ? s.segPending : ""}`}
        style={{ ...place(range, group.start, group.end ?? now), background: "var(--wf-waiting)", opacity: 0.85 }}
        title={group.summary}
      />
    ]
  return group.attempts.flatMap((attempt, index) => attemptSegments(group, attempt, group.attempts[index + 1], range, now))
}

const ticks = (range: Range): ReadonlyArray<number> => {
  const span = range.end - range.start
  const steps = [1000, 5000, 10_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000]
  const step = steps.find((candidate) => span / candidate <= 8) ?? 3_600_000
  return Array.from({ length: Math.floor(span / step) + 1 }, (_, index) => range.start + index * step)
}

const took = (group: Group, now: number) => duration((group.end ?? now) - group.start)

export const Timeline = ({
  groups,
  range,
  now,
  boots = [],
  selected: initial = null
}: {
  readonly groups: ReadonlyArray<Group>
  readonly range: Range
  readonly now: number
  readonly boots?: ReadonlyArray<Boot>
  readonly selected?: string | null
}) => {
  const [selected, setSelected] = useState<string | null>(initial)
  const [newestFirst, setNewestFirst] = useState(false)
  const ordered = newestFirst ? groups.toReversed() : groups
  const outages = boots.flatMap((boot, index) => {
    const next = boots[index + 1]
    return boot.to !== null && next !== undefined ? [{ from: boot.to, to: next.from, label: `${boot.id} died; ${next.id} resumed the run` }] : []
  })
  const chosen = groups.find((group) => group.id === selected)
  return (
    <div className={s.timeline}>
      <div className={s.timelineToolbar}>
        <span className={s.muted} style={{ fontSize: "var(--wf-text-sm)" }}>
          {groups.length} steps · {clock(range.start)} to {clock(range.end)}
        </span>
        <div className={s.row}>
          <button className={s.button} type="button" onClick={() => setNewestFirst(!newestFirst)}>
            {newestFirst ? "↓ Newest first" : "↑ Oldest first"}
          </button>
          <button className={s.button} type="button">Filter kinds</button>
        </div>
      </div>
      <div className={s.timelineGrid}>
        <div className={s.axis} />
        <div className={s.axis}>
          {ticks(range).map((tick) => (
            <span key={tick} className={s.axisLabel} style={{ left: place(range, tick, tick).left }}>
              +{duration(tick - range.start)}
            </span>
          ))}
        </div>
        <div className={s.axis} />
        {ordered.map((group) => (
          <div
            key={group.id}
            className={`${s.lane} ${s.laneHover} ${selected === group.id ? s.laneSelected : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`${group.name}: ${group.status}, ${group.attempts.length} attempts`}
            aria-expanded={selected === group.id}
            onClick={() => setSelected(selected === group.id ? null : group.id)}
            onKeyDown={(event) => (event.key === "Enter" || event.key === " " ? setSelected(selected === group.id ? null : group.id) : undefined)}
          >
            <div className={s.laneName}>
              <span aria-hidden style={{ color: "var(--wf-text-faint)", width: 12 }}>{kindGlyph[group.kind]}</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{group.name}</span>
              {group.attempts.length > 1 ? <Chip title="attempts">↻{group.attempts.length}</Chip> : null}
            </div>
            <div className={s.laneTrack}>
              {ticks(range).map((tick) => <span key={tick} className={s.gridLine} style={{ left: place(range, tick, tick).left }} />)}
              {outages.map((outage) => <span key={outage.from} className={s.bootBand} style={place(range, outage.from, outage.to)} title={outage.label} />)}
              {laneSegments(group, range, now)}
            </div>
            <div className={s.laneTook}>{took(group, now)}</div>
          </div>
        ))}
      </div>
      <div className={s.legend}>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-done)" }} />done</span>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-failed)" }} />attempt failed</span>
        <span><span className={s.legendSwatch} style={{ background: "repeating-linear-gradient(135deg, var(--wf-retrying-soft) 0 3px, transparent 3px 6px)", border: "1px dashed var(--wf-retrying)" }} />waiting to retry</span>
        <span><span className={s.legendSwatch} style={{ background: "repeating-linear-gradient(90deg, var(--wf-queued-soft) 0 3px, transparent 3px 5px)", border: "1px solid var(--wf-queued)" }} />queued</span>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-waiting)" }} />durable wait</span>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-interrupted)" }} />interrupted</span>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-accepted)" }} />failure accepted</span>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-compensating)" }} />compensation</span>
        <span><span className={s.legendSwatch} style={{ background: "var(--wf-failed-soft)" }} />no process (crash)</span>
      </div>
      {chosen === undefined ? null : (
        <div className={s.drawer}>
          <div className={s.row}>
            <StatusBadge status={chosen.status} live={chosen.end === null} />
            <strong>{chosen.name}</strong>
            <span className={s.muted}>{chosen.kind}{chosen.compensates === undefined ? "" : `, undoes ${chosen.compensates}`}</span>
            {chosen.summary === undefined ? null : <span className={s.muted}>· {chosen.summary}</span>}
          </div>
          {chosen.input === undefined && chosen.policy === undefined ? null : (
            <div style={{ display: "grid", gridTemplateColumns: chosen.policy === undefined ? "1fr" : "2fr 1fr", gap: 12 }}>
              {chosen.input === undefined ? <span /> : <Payload label="Input" value={chosen.input} />}
              {chosen.policy === undefined ? null : <Payload label="Retry policy" value={chosen.policy} />}
            </div>
          )}
          {chosen.attempts.length === 0 ? null : <AttemptList group={chosen} now={now} />}
        </div>
      )}
    </div>
  )
}
