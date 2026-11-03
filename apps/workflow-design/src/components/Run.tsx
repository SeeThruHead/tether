import React, { Fragment, useState } from "react"
import type { Execution, Group, WfEvent } from "../data/model"
import { ActionBar, Chip, Mono, Payload, StatusBadge } from "./Basics"
import { clock, duration, stamp } from "./format"
import s from "./wf.module.css"

const markdown = (text: string) =>
  text.split("**").map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : <Fragment key={index}>{part}</Fragment>))

export const RunHeader = ({ run, now }: { readonly run: Execution; readonly now: number }) => {
  const end = run.endedAt ?? now
  const live = run.endedAt === null
  const attempts = run.groups.reduce((total, group) => total + group.attempts.length, 0)
  const retried = run.groups.filter((group) => group.attempts.length > 1).length
  return (
    <div className={s.header}>
      <div className={s.headerTop}>
        <StatusBadge status={run.status} live={live} />
        <h2 className={s.headerTitle}>{run.workflow}</h2>
        <Mono>{run.id}</Mono>
        {run.boots.length > 1 ? <Chip title="Server processes that ran this execution">survived {run.boots.length - 1} restart</Chip> : null}
        <span style={{ flex: 1 }} />
        <ActionBar live={live} />
      </div>
      {run.currentDetails === undefined ? null : <div className={s.details}>{markdown(run.currentDetails)}</div>}
      <div className={s.facts}>
        {[
          ["Started", stamp(run.startedAt)],
          ["Ended", run.endedAt === null ? "still going" : stamp(run.endedAt)],
          ["Duration", duration(end - run.startedAt)],
          ["Trigger", run.trigger],
          ["Steps", `${run.groups.length}, ${attempts} attempts, ${retried} retried`],
          ["Running on", `boot ${run.boot}`],
          ["Events", String(run.events.length)],
          ["Model spend", "$1.5411"]
        ].map(([label, value]) => (
          <div key={label} className={s.fact}>
            <div className={s.factLabel}>{label}</div>
            <div className={s.factValue} title={value}>{value}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Payload label="Input" value={run.input} />
        {run.result === undefined ? <Payload label="Result" value={live ? "Appears when the run finishes." : null} /> : <Payload label="Result" value={run.result} />}
      </div>
    </div>
  )
}

type View = "events" | "steps" | "json"

const isBad = (event: WfEvent) => ["attempt failed", "failed", "server restarted", "interrupted"].includes(event.kind)

const kindColour = (event: WfEvent): string => {
  if (isBad(event)) return "var(--wf-failed)"
  if (event.kind === "accepted failure") return "var(--wf-accepted)"
  if (event.kind.startsWith("clock") || event.kind.startsWith("deferred")) return "var(--wf-waiting)"
  if (event.kind === "resumed") return "var(--wf-interrupted)"
  if (event.kind === "completed" || event.kind === "finished") return "var(--wf-done)"
  return "var(--wf-text)"
}

const EventsView = ({ events, groups }: { readonly events: ReadonlyArray<WfEvent>; readonly groups: ReadonlyArray<Group> }) => {
  const [open, setOpen] = useState<number | null>(null)
  const [newestFirst, setNewestFirst] = useState(true)
  const shown = newestFirst ? events.toReversed() : events
  const name = (id: string | undefined) => groups.find((group) => group.id === id)?.name ?? ""
  return (
    <>
      <div className={s.row} style={{ justifyContent: "flex-end", marginBottom: 6 }}>
        <button className={s.button} type="button" onClick={() => setNewestFirst(!newestFirst)}>{newestFirst ? "Newest first" : "Oldest first"}</button>
      </div>
      <table className={s.history}>
        <thead>
          <tr><th style={{ width: 44 }}>#</th><th style={{ width: 82 }}>Time</th><th style={{ width: 210 }}>Event</th><th>Step and key field</th></tr>
        </thead>
        <tbody>
          {shown.map((event) => (
            <Fragment key={event.n}>
              <tr
                className={`${s.historyRow} ${isBad(event) ? s.rowFailed : ""}`}
                tabIndex={0}
                aria-expanded={open === event.n}
                onClick={() => setOpen(open === event.n ? null : event.n)}
                onKeyDown={(keyEvent) => (keyEvent.key === "Enter" ? setOpen(open === event.n ? null : event.n) : undefined)}
              >
                <td><a href={`#event-${event.n}`} className={s.mono} onClick={(click) => click.stopPropagation()}>{event.n}</a></td>
                <td className={s.mono}>{clock(event.at)}</td>
                <td style={{ color: kindColour(event), fontWeight: 600 }}>{event.kind}</td>
                <td>
                  {event.group === undefined ? null : <strong style={{ marginRight: 8 }}>{name(event.group)}</strong>}
                  <span className={s.keyLabel}>{event.key.label}</span>
                  <span className={s.keyValue}>{event.key.value}</span>
                </td>
              </tr>
              {open === event.n ? (
                <tr><td colSpan={4} style={{ background: "var(--wf-bg)" }}><Payload label={`Event ${event.n}: ${event.kind}`} value={event.fields} /></td></tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </>
  )
}

const StepsView = ({ groups, now }: { readonly groups: ReadonlyArray<Group>; readonly now: number }) => (
  <table className={s.history}>
    <thead>
      <tr><th>Step</th><th style={{ width: 150 }}>Status</th><th style={{ width: 90 }}>Attempts</th><th style={{ width: 90 }}>Took</th><th>Last outcome</th></tr>
    </thead>
    <tbody>
      {groups.map((group) => {
        const last = group.attempts.at(-1)?.outcome
        const summary = last === undefined ? group.summary ?? "" : last._tag === "failure" ? `${last.error.tag}: ${last.error.message}` : last._tag === "interrupted" ? last.by : last._tag === "accepted" ? last.note : last._tag === "success" ? JSON.stringify(last.output) ?? "" : "running"
        return (
          <tr key={group.id} className={s.historyRow}>
            <td><strong>{group.name}</strong> <span className={s.faint}>{group.kind}</span></td>
            <td><StatusBadge status={group.status} live={group.end === null} /></td>
            <td className={s.mono}>{group.attempts.length}</td>
            <td className={s.mono}>{duration((group.end ?? now) - group.start)}</td>
            <td><span className={s.keyValue}>{summary}</span></td>
          </tr>
        )
      })}
    </tbody>
  </table>
)

export const History = ({ run, now }: { readonly run: Execution; readonly now: number }) => {
  const [view, setView] = useState<View>("events")
  const views: ReadonlyArray<readonly [View, string]> = [["events", `Events ${run.events.length}`], ["steps", `By step ${run.groups.length}`], ["json", "JSON"]]
  return (
    <div>
      <div className={s.tabs} role="tablist">
        {views.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={view === id} className={`${s.tab} ${view === id ? s.tabActive : ""}`} type="button" onClick={() => setView(id)}>{label}</button>
        ))}
      </div>
      {view === "events" ? <EventsView events={run.events} groups={run.groups} /> : null}
      {view === "steps" ? <StepsView groups={run.groups} now={now} /> : null}
      {view === "json" ? <Payload label="Journal" value={run.events} /> : null}
    </div>
  )
}

export const Relationships = () => (
  <div className={s.tree}>
    {[
      { depth: 0, name: "Review", id: "90579c2f1b01", status: "waiting" as const, note: "this run" },
      { depth: 1, name: "Change", id: "1c7e02aa94d0", status: "running" as const, note: "started by the review's PR comment" },
      { depth: 2, name: "Inspect", id: "77ab0c3e2f19", status: "done" as const, note: "child" },
      { depth: 1, name: "Label", id: "e01f9d24c3b7", status: "failed" as const, note: "child, 2 attempts" }
    ].map((node) => (
      <div key={node.id} className={s.treeNode} style={{ marginLeft: node.depth * 26 }}>
        <span className={s.faint}>{node.depth === 0 ? "●" : "└"}</span>
        <StatusBadge status={node.status} live={node.status === "running"} />
        <strong>{node.name}</strong>
        <Mono>{node.id}</Mono>
        <span className={s.muted}>{node.note}</span>
      </div>
    ))}
  </div>
)
