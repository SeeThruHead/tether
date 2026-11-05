export type GroupKind = "activity" | "agent" | "model" | "tool" | "timer" | "wait" | "child"

export type GroupStatus = "running" | "done" | "accepted" | "failed" | "waiting"

export type TryStatus = "running" | "done" | "accepted" | "failed" | "interrupted"

export type Try = {
  readonly n: number
  readonly start: number
  readonly end: number | null
  readonly status: TryStatus
}

export type Group = {
  readonly id: string
  readonly kind: GroupKind
  readonly name: string
  readonly start: number
  readonly end: number | null
  readonly status: GroupStatus
  readonly attempts: number
  readonly tries: ReadonlyArray<Try>
  readonly detail: string
  readonly children: ReadonlyArray<Group>
}

export type Point = {
  readonly id: string
  readonly at: number
  readonly kind: "signal" | "timer" | "note"
  readonly label: string
  readonly detail: string
}

export type Outage = { readonly id: string; readonly from: number; readonly to: number | null; readonly label: string }

export type ExecutionStatus = "running" | "waiting" | "done" | "failed"

export type Execution = {
  readonly id: string
  readonly type: string
  readonly status: ExecutionStatus
  readonly start: number
  readonly end: number | null
  readonly groups: ReadonlyArray<Group>
  readonly points: ReadonlyArray<Point>
  readonly outages: ReadonlyArray<Outage>
}
