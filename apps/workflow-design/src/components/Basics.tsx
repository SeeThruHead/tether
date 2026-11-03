import React, { type ReactNode, useState } from "react"
import type { Failure, Status } from "../data/model"
import { statusLabel, statusMeaning } from "./format"
import s from "./wf.module.css"

const tone = (status: Status) => ({ color: `var(--wf-${status})`, background: `var(--wf-${status}-soft)` })

export const Specimen = ({ label, children }: { readonly label?: string; readonly children: ReactNode }) => (
  <div className={s.specimen}>
    {label === undefined ? null : <div className={s.specimenLabel}>{label}</div>}
    {children}
  </div>
)

export const StatusBadge = ({ status, live = false }: { readonly status: Status; readonly live?: boolean }) => (
  <span className={s.badge} style={tone(status)} title={statusMeaning[status]}>
    <span className={`${s.dot} ${live ? s.pulse : ""}`} />
    {statusLabel[status]}
  </span>
)

export const Chip = ({ children, title }: { readonly children: ReactNode; readonly title?: string }) => (
  <span className={s.chip} title={title}>
    {children}
  </span>
)

export const Mono = ({ children }: { readonly children: ReactNode }) => <span className={s.mono}>{children}</span>

export const Payload = ({ label, value }: { readonly label: string; readonly value: unknown }) => {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? "null"
  const [copied, setCopied] = useState(false)
  return (
    <div>
      <div className={s.payloadHead}>
        <span>{label}</span>
        <button
          className={s.copy}
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(text)
            setCopied(true)
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className={s.payload}>{text}</pre>
    </div>
  )
}

const kindLabel = { failure: "typed failure", defect: "defect (a bug)", interrupt: "interrupt" } as const

const FailureBody = ({ failure }: { readonly failure: Failure }) => (
  <>
    <div className={s.row}>
      <span className={s.failureTag}>{failure.tag}</span>
      <Chip title="How Effect classified it">{kindLabel[failure.kind]}</Chip>
      <Chip title="Whether the retry policy will try again">{failure.retryable ? "retryable" : "not retryable"}</Chip>
    </div>
    <div className={s.failureMessage}>{failure.message}</div>
    {failure.detail === undefined ? null : <Payload label="Detail" value={failure.detail} />}
    {failure.stack === undefined ? null : (
      <details>
        <summary className={s.muted}>Stack trace</summary>
        <pre className={s.payload}>{failure.stack}</pre>
      </details>
    )}
    {failure.cause === undefined ? null : (
      <div className={s.cause}>
        <span className={s.faint} style={{ fontSize: "var(--wf-text-xs)" }}>
          caused by
        </span>
        <FailureBody failure={failure.cause} />
      </div>
    )}
  </>
)

export const FailurePanel = ({ failure }: { readonly failure: Failure }) => (
  <div className={s.failure}>
    <FailureBody failure={failure} />
  </div>
)

export type BannerTone = "failed" | "waiting" | "retrying" | "suspended" | "interrupted"

export const StuckBanner = ({
  tone: bannerTone,
  title,
  children,
  actions = []
}: {
  readonly tone: BannerTone
  readonly title: string
  readonly children: ReactNode
  readonly actions?: ReadonlyArray<string>
}) => (
  <div className={s.banner} style={{ background: `var(--wf-${bannerTone}-soft)`, borderColor: `var(--wf-${bannerTone})` }} role="status">
    <span className={s.bannerIcon} style={{ color: `var(--wf-${bannerTone})` }} aria-hidden>
      ●
    </span>
    <div>
      <div className={s.bannerTitle}>{title}</div>
      <div className={s.bannerText}>{children}</div>
      {actions.length === 0 ? null : (
        <div className={s.bannerAction}>
          {actions.map((action) => (
            <button key={action} className={s.button} type="button">
              {action}
            </button>
          ))}
        </div>
      )}
    </div>
  </div>
)

export const ActionBar = ({ live }: { readonly live: boolean }) => (
  <div className={s.row}>
    {live ? (
      <>
        <button className={`${s.button} ${s.primary}`} type="button">
          Send a message
        </button>
        <button className={s.button} type="button">
          Interrupt…
        </button>
      </>
    ) : (
      <>
        <button className={`${s.button} ${s.primary}`} type="button">
          Run again with this input
        </button>
        <button className={s.button} type="button">
          Retry from a failed step…
        </button>
      </>
    )}
    <button className={s.button} type="button">
      Download journal
    </button>
  </div>
)

const statuses: ReadonlyArray<Status> = ["queued", "running", "waiting", "retrying", "done", "accepted", "failed", "interrupted", "compensating", "suspended"]

export const StatusSwatches = () => (
  <div className={s.swatches}>
    {statuses.map((status) => (
      <div key={status} className={s.swatch}>
        <div className={s.swatchColour} style={{ background: `var(--wf-${status}-soft)` }}>
          <span style={{ width: 28, height: 12, borderRadius: 3, background: `var(--wf-${status})` }} />
          <StatusBadge status={status} live={status === "running"} />
        </div>
        <div className={s.swatchMeta}>
          <Mono>--wf-{status}</Mono>
          <div className={s.muted}>{statusMeaning[status]}</div>
        </div>
      </div>
    ))}
  </div>
)

const surfaces = ["bg", "panel", "sunken", "raised", "border", "border-strong", "text", "text-muted", "text-faint", "accent", "accent-soft", "grid"]

export const SurfaceSwatches = () => (
  <div className={s.swatches}>
    {surfaces.map((name) => (
      <div key={name} className={s.swatch}>
        <div className={s.swatchColour} style={{ background: `var(--wf-${name})` }} />
        <div className={s.swatchMeta}>
          <Mono>--wf-{name}</Mono>
        </div>
      </div>
    ))}
  </div>
)
