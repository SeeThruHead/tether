import React from "react"
import { Chip, Mono } from "./Basics"
import { duration } from "./format"
import s from "./wf.module.css"

type Turn = { readonly role: "user" | "model" | "tool call" | "tool result" | "wait"; readonly text: string; readonly ms: number; readonly tool?: string; readonly failed?: boolean; readonly tokens?: number }

const turns: ReadonlyArray<Turn> = [
  { role: "user", text: "Review sth/sth-life against its AGENTS.md. Fix what is small and safe; write docs/reviews/architecture-2026-11-02.md.", ms: 0 },
  { role: "model", text: "I'll start with AGENTS.md and the layout it describes, then check each package against it.", ms: 6200, tokens: 18233 },
  { role: "tool call", tool: "read", text: "AGENTS.md", ms: 40 },
  { role: "tool result", tool: "read", text: "# sth-life … (412 lines)", ms: 0 },
  { role: "tool call", tool: "bash", text: "bun run typecheck", ms: 2100 },
  { role: "tool result", tool: "bash", text: "src/app.ts(14,3): error TS2322 …", ms: 0, failed: true },
  { role: "wait", text: "Out of tokens: ChatGPT usage limit (plus plan). Durable clock set for 2m 12s; the conversation carries on afterwards.", ms: 132000 },
  { role: "model", text: "Carrying on from where I stopped. The type error is a stale field; I'll fix it and note it in the review.", ms: 4100, tokens: 9120 },
  { role: "tool call", tool: "edit", text: "src/app.ts: amount: number", ms: 30 },
  { role: "model", text: "Done. Wrote the review and opened a pull request.", ms: 3900, tokens: 6440 }
]

const roleColour: Readonly<Record<Turn["role"], string>> = {
  user: "var(--wf-text-muted)",
  model: "var(--wf-model)",
  "tool call": "var(--wf-tool)",
  "tool result": "var(--wf-tool)",
  wait: "var(--wf-waiting)"
}

export const Transcript = () => (
  <div className={s.transcript}>
    {turns.map((turn, index) => (
      <div key={index} className={s.turn} style={turn.role === "wait" ? { background: "var(--wf-waiting-soft)" } : turn.failed ? { borderColor: "var(--wf-failed)" } : undefined}>
        <span className={s.turnRole} style={{ color: roleColour[turn.role] }}>{turn.tool === undefined ? turn.role : `${turn.role === "tool call" ? "→" : "←"} ${turn.tool}`}</span>
        <span style={{ fontFamily: turn.role.startsWith("tool") ? "var(--wf-font-mono)" : undefined, fontSize: turn.role.startsWith("tool") ? 12.5 : undefined }}>{turn.text}</span>
        <span className={s.mono} style={{ textAlign: "right", color: "var(--wf-text-faint)" }}>{turn.ms === 0 ? "" : duration(turn.ms)}</span>
      </div>
    ))}
  </div>
)

export const AgentSummary = () => (
  <div className={s.row}>
    <Chip>gpt-6-astra</Chip>
    <Chip>28 turns</Chip>
    <Chip>28 tool calls, 1 failed</Chip>
    <Chip>812k in · 22k out · 612k cached</Chip>
    <Chip>$1.5411</Chip>
    <Chip>1 wait for tokens</Chip>
    <Mono>conversation 90579c2f/agent</Mono>
  </div>
)
