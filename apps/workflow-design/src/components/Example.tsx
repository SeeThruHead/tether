import React, { useEffect, useRef, useState } from "react"
import useBaseUrl from "@docusaurus/useBaseUrl"
import { useColorMode } from "@docusaurus/theme-common"
import styles from "./Example.module.css"

const fitHeight = (frame: HTMLIFrameElement | null) => {
  const body = frame?.contentDocument?.body
  if (frame === null || body === undefined || body === null) return
  frame.style.height = `${Math.max(body.scrollHeight, 80)}px`
}

const Picker = ({
  label,
  options,
  value,
  choose
}: {
  readonly label: string
  readonly options: ReadonlyArray<string>
  readonly value: string
  readonly choose: (value: string) => void
}) => (
  <div className={styles.picker} role="radiogroup" aria-label={label}>
    {options.map((option) => (
      <button
        key={option}
        type="button"
        role="radio"
        aria-checked={option === value}
        className={option === value ? styles.pickOn : styles.pick}
        onClick={() => choose(option)}
      >
        {option}
      </button>
    ))}
  </div>
)

export const Example = ({ story, caption }: { readonly story: string; readonly caption?: string }) => {
  const { colorMode } = useColorMode()
  const [scheme, setScheme] = useState<string>(colorMode)
  const [width, setWidth] = useState("desktop")
  const frame = useRef<HTMLIFrameElement>(null)
  const base = useBaseUrl("/storybook/iframe.html")
  const source = `${base}?id=${story}&viewMode=story&globals=scheme:${scheme}`

  useEffect(() => setScheme(colorMode), [colorMode])
  useEffect(() => {
    const timer = window.setInterval(() => fitHeight(frame.current), 500)
    return () => window.clearInterval(timer)
  }, [source, width])

  return (
    <figure className={styles.example}>
      <div className={styles.bar}>
        <figcaption>{caption ?? "Live example"}</figcaption>
        <div className={styles.pickers}>
          <Picker label="Scheme" options={["light", "dark"]} value={scheme} choose={setScheme} />
          <Picker label="Width" options={["desktop", "phone"]} value={width} choose={setWidth} />
        </div>
      </div>
      <div className={width === "phone" ? styles.phoneStage : styles.stage}>
        <iframe
          ref={frame}
          key={source}
          title={caption ?? story}
          className={width === "phone" ? styles.phone : styles.frame}
          src={source}
          onLoad={() => fitHeight(frame.current)}
        />
      </div>
      <a className={styles.open} href={`${useBaseUrl("/storybook/")}?path=/story/${story}`}>
        Open in Storybook · {story}
      </a>
    </figure>
  )
}
