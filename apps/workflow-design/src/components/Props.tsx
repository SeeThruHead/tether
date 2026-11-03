import React from "react"
import CodeBlock from "@theme/CodeBlock"
import props from "../props.json"

const sources: Readonly<Record<string, string>> = props

export const Props = ({ file }: { readonly file: string }) => {
  const source = sources[file]
  if (source === undefined) return <p>No exports found in {file}.</p>
  return (
    <CodeBlock language="ts" title={`packages/ui/src/${file}`}>
      {source}
    </CodeBlock>
  )
}
