import React, { Fragment } from "react"
import type { Attempt, Group, Outcome } from "../data/model"
import { Chip, FailurePanel, Mono, Payload, StatusBadge } from "./Basics"
import { clock, duration } from "./format"
import s from "./wf.module.css"

const outcomeStatus = (outcome: Outcome) => {
  if (outcome._tag === "success") return "done" as const
  if (outcome._tag === "accepted") return "accepted" as const
  if (outcome._tag === "failure") return "failed" as const
  if (outcome._tag === "interrupted") return "interrupted" as const
  return "running" as const
}

const reasonText: Readonly<Record<Attempt["reason"], string>> = {
  first: "first try",
  retry: "retry",
  restart: "after restart",
  "after wait": "after a wait"
}

const OutcomeBody = ({ attempt }: { readonly attempt: Attempt }) => {
  const outcome = attempt.outcome
  if (outcome._tag === "failure") return <FailurePanel failure={outcome.error} />
  if (outcome._tag === "interrupted") return <span>Stopped: {outcome.by}</span>
  if (outcome._tag === "accepted")
    return (
      <div className={s.stack}>
        <span>{outcome.note}</span>
        <Payload label="Output" value={outcome.output} />
      </div>
    )
  if (outcome._tag === "success") return <Payload label="Output" value={outcome.output} />
  return <span className={s.muted}>Running{attempt.heartbeat === undefined ? "" : `, last heartbeat ${clock(attempt.heartbeat.at)}: ${attempt.heartbeat.detail}`}</span>
}

export const AttemptList = ({ group, now }: { readonly group: Group; readonly now: number }) => (
  <div className={s.attempts} role="list" aria-label={`Attempts of ${group.name}`}>
    {group.attempts.map((attempt, index) => {
      const next = group.attempts[index + 1]
      const ended = attempt.endedAt ?? now
      const started = attempt.startedAt ?? attempt.scheduledAt
      const waitTo = next?.scheduledAt ?? attempt.nextRetryAt
      return (
        <Fragment key={attempt.n}>
          <div className={s.attemptRow} role="listitem">
            <div className={s.stack} style={{ gap: 2 }}>
              <strong>#{attempt.n}</strong>
              <span className={s.faint} style={{ fontSize: "var(--wf-text-xs)" }}>{reasonText[attempt.reason]}</span>
            </div>
            <div className={s.stack} style={{ gap: 2 }}>
              <StatusBadge status={outcomeStatus(attempt.outcome)} live={attempt.endedAt === null} />
              <Mono>{clock(started)}</Mono>
            </div>
            <OutcomeBody attempt={attempt} />
            <div className={s.stack} style={{ gap: 2, textAlign: "right" }}>
              <Mono>{duration(ended - started)}</Mono>
              <Chip title="The server process that ran this attempt">boot {attempt.boot}</Chip>
            </div>
          </div>
          {waitTo === undefined || attempt.endedAt === null ? null : (
            <div className={s.waitRow}>
              {next === undefined ? `next attempt at ${clock(waitTo)}` : `waited ${duration(waitTo - attempt.endedAt)} before #${next.n}`}
            </div>
          )}
        </Fragment>
      )
    })}
  </div>
)

export const PendingCard = ({ group, now }: { readonly group: Group; readonly now: number }) => {
  const last = group.attempts.at(-1)
  const failure = last?.outcome._tag === "failure" ? last.outcome.error : undefined
  const max = group.policy?.maxAttempts
  return (
    <div className={s.card}>
      <div className={s.stack}>
        <div className={s.row}>
          <StatusBadge status={group.status} live />
          <strong>{group.name}</strong>
        </div>
        <div className={s.kv}>
          <span className={s.kvKey}>Attempt</span>
          <span>
            <Mono>{last?.n ?? 0}{max === undefined ? "" : ` / ${max}`}</Mono>
            {max === undefined ? null : <span className={s.muted}> · {max - (last?.n ?? 0)} left</span>}
          </span>
          {last?.nextRetryAt === undefined ? null : (
            <>
              <span className={s.kvKey}>Next attempt</span>
              <span>
                {clock(last.nextRetryAt)} <span className={s.countdown}>in {duration(last.nextRetryAt - now)}</span>
              </span>
            </>
          )}
          <span className={s.kvKey}>Retry policy</span>
          <span>{group.policy?.backoff ?? "none"}</span>
          <span className={s.kvKey}>Retries on</span>
          <span>{group.policy?.retryOn ?? "nothing"}</span>
          <span className={s.kvKey}>Last ran on</span>
          <span>boot <Mono>{last?.boot}</Mono></span>
          <span className={s.kvKey}>Failures so far</span>
          <span>{group.attempts.filter((attempt) => attempt.outcome._tag === "failure").map((attempt) => (attempt.outcome._tag === "failure" ? attempt.outcome.error.tag : "")).join(" → ")}</span>
        </div>
        <div className={s.row}>
          <button className={`${s.button} ${s.primary}`} type="button">Retry now</button>
          <button className={s.button} type="button">Pause retries</button>
          <button className={s.button} type="button">Give up</button>
        </div>
      </div>
      <div className={s.stack}>
        <div className={s.payloadHead}>Last failure</div>
        {failure === undefined ? <span className={s.muted}>None yet</span> : <FailurePanel failure={failure} />}
      </div>
    </div>
  )
}
