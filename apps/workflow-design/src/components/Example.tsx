import React, { useEffect, useRef } from "react"
import useBaseUrl from "@docusaurus/useBaseUrl"
import styles from "./Example.module.css"

type Examples = { readonly mount: (name: string, element: HTMLElement) => () => void }

const stylesheet = (doc: Document, href: string) => {
  if (doc.querySelector("link[data-examples]") !== null) return
  const link = doc.createElement("link")
  link.rel = "stylesheet"
  link.href = href
  link.dataset["examples"] = ""
  doc.head.append(link)
}

export const Example = ({
  name,
  caption,
  height
}: {
  readonly name: string
  readonly caption?: string
  readonly height?: number
}) => {
  const ref = useRef<HTMLDivElement>(null)
  const script = useBaseUrl("/examples/examples.js")
  const css = useBaseUrl("/examples/assets/stylex.css")

  useEffect(() => {
    const element = ref.current
    if (element === null) return undefined
    stylesheet(document, css)
    const absolute = new URL(script, window.location.href).href
    const loaded: Promise<Examples> = import(/* webpackIgnore: true */ absolute)
    const disposed = { now: false, dispose: (): void => undefined }
    loaded.then((examples) => {
      if (disposed.now) return
      disposed.dispose = examples.mount(name, element)
    })
    return () => {
      disposed.now = true
      disposed.dispose()
    }
  }, [name, script, css])

  return (
    <div className={styles.demo}>
      <div className={styles.bar}>
        <span>{caption ?? "Live example"}</span>
        <span className={styles.tag}>@tether/ui · {name}</span>
      </div>
      <div
        className={styles.example}
        ref={ref}
        style={height === undefined ? undefined : { height, overflow: "auto" }}
      />
    </div>
  )
}

export const NotImplemented = ({ name }: { readonly name: string }) => (
  <div className={styles.demo}>
    <div className={styles.bar}>
      <span>Not in the kit yet</span>
      <span className={styles.tag}>{name}</span>
    </div>
    <div className={styles.missing}>Not implemented yet</div>
  </div>
)
