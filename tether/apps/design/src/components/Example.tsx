import React, { useEffect, useRef } from "react"
import useBaseUrl from "@docusaurus/useBaseUrl"
import styles from "./Design.module.css"

type Examples = { readonly mount: (name: string, element: HTMLElement) => () => void }

const stylesheet = (doc: Document, href: string) => {
  if (doc.querySelector("link[data-examples]") !== null) return
  const link = doc.createElement("link")
  link.rel = "stylesheet"
  link.href = href
  link.dataset["examples"] = ""
  doc.head.append(link)
}

const phonePage = (script: string, css: string, name: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${css}"><style>body{margin:0;padding:0;background:#F5F6F8;font-family:Inter,-apple-system,system-ui,sans-serif}@keyframes tether-pulse{0%,100%{opacity:1}50%{opacity:.35}}@keyframes tether-march{from{background-position:0 0}to{background-position:32px 0}}</style></head><body><div id="example"></div><script type="module">import { mount } from "${script}"; mount(${JSON.stringify(name)}, document.getElementById("example"))</script></body></html>`

export const Example = ({
  name,
  caption,
  phone,
  height
}: {
  readonly name: string
  readonly caption?: string
  readonly phone?: boolean
  readonly height?: number
}) => {
  const ref = useRef<HTMLDivElement>(null)
  const script = useBaseUrl("/examples/examples.js")
  const css = useBaseUrl("/examples/assets/stylex.css")

  useEffect(() => {
    const element = ref.current
    if (element === null || phone === true) return undefined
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
  }, [name, script, css, phone])

  const absolute = (path: string) => (typeof window === "undefined" ? path : new URL(path, window.location.href).href)

  return (
    <div className={styles.demo}>
      {caption === undefined ? null : (
        <div className={styles.demoBar}>
          <span>{caption}</span>
          {phone === true ? <span className={styles.demoTag}>phone, 393 px</span> : null}
        </div>
      )}
      {phone === true ? (
        <div className={styles.phoneStage}>
          <iframe
            className={styles.phone}
            title={`${name} on the phone`}
            style={{ height: height ?? 600 }}
            srcDoc={phonePage(absolute(script), absolute(css), name)}
          />
        </div>
      ) : (
        <div className={styles.example} ref={ref} style={height === undefined ? undefined : { minHeight: height }} />
      )}
    </div>
  )
}
