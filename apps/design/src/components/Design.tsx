import React from "react"
import type { ReactNode } from "react"
import styles from "./Design.module.css"

export const NotImplemented = ({ name }: { readonly name: string }) => (
  <div className={styles.demo}>
    <div className={styles.demoBar}>
      <span>Live example</span>
      <span className={styles.demoTag}>{name}</span>
    </div>
    <div className={styles.notImplemented}>Not implemented yet</div>
  </div>
)

export const Swatch = ({
  name,
  value,
  note
}: {
  readonly name: string
  readonly value: string
  readonly note?: string
}) => (
  <div className={styles.swatch}>
    <div className={styles.chip} style={{ background: value }} />
    <div>
      <div className={styles.swatchName}>{name}</div>
      <code className={styles.swatchValue}>{value}</code>
      {note === undefined ? null : <div className={styles.swatchNote}>{note}</div>}
    </div>
  </div>
)

export const Swatches = ({ children }: { readonly children: ReactNode }) => (
  <div className={styles.swatches}>{children}</div>
)

export const Rule = ({ kind, children }: { readonly kind: "do" | "dont"; readonly children: ReactNode }) => (
  <div className={kind === "do" ? styles.do : styles.dont}>
    <b>{kind === "do" ? "Do" : "Don't"}</b>
    <div>{children}</div>
  </div>
)

export const Rules = ({ children }: { readonly children: ReactNode }) => <div className={styles.rules}>{children}</div>

export const Status = ({ state }: { readonly state: "planned" | "building" | "signed-off" }) => (
  <span className={styles[state]}>{state === "signed-off" ? "Signed off" : state === "building" ? "Building" : "Planned"}</span>
)
