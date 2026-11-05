import type { Turn } from "../workflow/Agent.ts"
import type { Attempt, Execution, Failure, Group, WfEvent } from "../workflow/model.ts"
import type { RelatedRun } from "../workflow/Run.ts"

const t0 = Date.UTC(2026, 10, 2, 7, 0, 0)
const at = (seconds: number) => t0 + seconds * 1000

const bootA = "6180d949"
const bootB = "a03c11e2"

export const upstream502: Failure = {
  tag: "ForgeError",
  message: "gitea answered 502 for POST /repos/sth/sth-life/pulls",
  kind: "failure",
  retryable: true,
  detail: { status: 502, body: { error: "bad_gateway", detail: "the edge could not reach the origin" } },
  cause: {
    tag: "ResponseError",
    message: "StatusCode: non 2xx status code (502 POST https://gitea.sthloc.vip/api/v1/repos/sth/sth-life/pulls)",
    kind: "failure",
    retryable: true
  },
  stack: [
    "ForgeError: gitea answered 502 for POST /repos/sth/sth-life/pulls",
    "    at openPullRequest (apps/server/src/Forge.ts:142:18)",
    "    at step open pull request (apps/server/src/Steps.ts:121:9)"
  ].join("\n")
}

const rateLimited: Failure = {
  tag: "RateLimited",
  message: "gitea rate limited the call, retry after 20s",
  kind: "failure",
  retryable: true,
  detail: { status: 429, retryAfter: "20s" }
}

const reset: Failure = {
  tag: "NetworkError",
  message: "git clone: ECONNRESET (the connection was reset by the ward's upstream)",
  kind: "failure",
  retryable: true,
  detail: {
    code: "ECONNRESET",
    exitCode: 128,
    stderr: "fatal: early EOF\nfatal: fetch-pack: invalid index-pack output"
  }
}

const typecheck = {
  exitCode: 1,
  stdout: "",
  stderr:
    "src/app.ts(14,3): error TS2322: Type 'string' is not assignable to type 'number'.\nerror: script \"typecheck\" exited with code 1"
}

const attempt = (fields: Partial<Attempt> & Pick<Attempt, "n" | "scheduledAt" | "outcome">): Attempt => ({
  reason: fields.n === 1 ? "first" : "retry",
  startedAt: fields.scheduledAt,
  endedAt: null,
  boot: bootA,
  ...fields
})

export const reviewGroups: ReadonlyArray<Group> = [
  {
    id: "open-box",
    kind: "activity",
    name: "open box",
    input: { box: "tether-90579c2f1b01", spec: "review" },
    status: "done",
    start: at(0),
    end: at(1.2),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(0),
        endedAt: at(1.2),
        outcome: { _tag: "success", output: { image: "tether-sandbox:e75a5dd2", reused: true } }
      })
    ]
  },
  {
    id: "check-out",
    kind: "activity",
    name: "check out",
    input: {
      command: "git clone --depth 1 https://gitea.sthloc.vip/sth/sth-life.git /work",
      box: "tether-90579c2f1b01"
    },
    policy: { maxAttempts: 5, backoff: "1s × 2, up to 30s", retryOn: "network errors, 5xx, 429" },
    status: "done",
    start: at(1.3),
    end: at(9.4),
    attempts: [
      attempt({ n: 1, scheduledAt: at(1.3), endedAt: at(4.1), outcome: { _tag: "failure", error: reset } }),
      attempt({
        n: 2,
        scheduledAt: at(5.1),
        endedAt: at(9.4),
        outcome: { _tag: "success", output: { exitCode: 0, stdout: "Cloning into '/work'...\n" } }
      })
    ]
  },
  {
    id: "install",
    kind: "activity",
    name: "install",
    input: { command: "bun install --frozen-lockfile" },
    status: "done",
    start: at(9.5),
    end: at(18.3),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(9.5),
        startedAt: at(10.4),
        endedAt: at(18.3),
        outcome: { _tag: "success", output: { exitCode: 0, stdout: "564 packages installed [8.71s]" } }
      })
    ]
  },
  {
    id: "typecheck",
    kind: "activity",
    name: "typecheck and lint",
    input: { command: "bun run typecheck && bun run lint", mayFail: true },
    status: "accepted",
    start: at(18.4),
    end: at(20.5),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(18.4),
        endedAt: at(20.5),
        outcome: {
          _tag: "accepted",
          output: typecheck,
          note: "exit 1; the workflow carries on and hands the errors to the agent"
        }
      })
    ]
  },
  {
    id: "seal",
    kind: "activity",
    name: "seal box",
    status: "done",
    start: at(20.6),
    end: at(20.8),
    attempts: [attempt({ n: 1, scheduledAt: at(20.6), endedAt: at(20.8), outcome: { _tag: "success", output: null } })]
  },
  {
    id: "agent",
    kind: "agent",
    name: "agent",
    summary: "Review the architecture against AGENTS.md",
    input: {
      model: "gpt-6-astra",
      prompt: "Review sth/sth-life against its AGENTS.md…",
      tools: ["read", "write", "edit", "bash"]
    },
    status: "done",
    start: at(21),
    end: at(452),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(21),
        endedAt: at(190),
        outcome: { _tag: "interrupted", by: `server process ${bootA} was killed` }
      }),
      attempt({
        n: 2,
        reason: "restart",
        boot: bootB,
        scheduledAt: at(196),
        endedAt: at(260),
        outcome: {
          _tag: "failure",
          error: {
            tag: "OutOfTokens",
            message: "ChatGPT usage limit reached (plus plan), resets in 2m",
            kind: "failure",
            retryable: true,
            detail: { retryInMs: 120000 }
          }
        }
      }),
      attempt({
        n: 3,
        reason: "after wait",
        boot: bootB,
        scheduledAt: at(392),
        endedAt: at(452),
        outcome: {
          _tag: "success",
          output: { turns: 28, toolCalls: 28, cost: 1.5411, tokens: { input: 812233, output: 22110, cached: 612000 } }
        }
      })
    ]
  },
  {
    id: "wait-tokens",
    kind: "clock",
    name: "agent wait 1",
    summary: "Out of tokens, resume when the limit resets",
    status: "done",
    start: at(260),
    end: at(392),
    attempts: []
  },
  {
    id: "unseal",
    kind: "activity",
    name: "unseal box",
    status: "done",
    start: at(453),
    end: at(453.6),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(453),
        endedAt: at(453.6),
        boot: bootB,
        outcome: { _tag: "success", output: null }
      })
    ]
  },
  {
    id: "open-pr",
    kind: "activity",
    name: "open pull request",
    input: { repo: "sth/sth-life", head: "tether/review-2026-11-02", title: "Architecture review 2026-11-02" },
    policy: { maxAttempts: 5, backoff: "2s × 2, up to 60s, or Retry-After", retryOn: "5xx, 429, network errors" },
    status: "done",
    start: at(454),
    end: at(486),
    attempts: [
      attempt({
        n: 1,
        boot: bootB,
        scheduledAt: at(454),
        endedAt: at(454.4),
        outcome: { _tag: "failure", error: upstream502 }
      }),
      attempt({
        n: 2,
        boot: bootB,
        scheduledAt: at(456.4),
        endedAt: at(456.7),
        outcome: { _tag: "failure", error: rateLimited }
      }),
      attempt({
        n: 3,
        boot: bootB,
        scheduledAt: at(476.7),
        endedAt: at(486),
        outcome: { _tag: "success", output: { number: 41, url: "https://gitea.sthloc.vip/sth/sth-life/pulls/41" } }
      })
    ]
  },
  {
    id: "await-review",
    kind: "deferred",
    name: "await review",
    summary: "Wait for a comment, a merge or a close on PR #41",
    status: "waiting",
    start: at(487),
    end: null,
    attempts: []
  }
]

const keyOf = (_group: Group, attemptValue: Attempt): { label: string; value: string } => {
  const outcome = attemptValue.outcome
  if (outcome._tag === "failure") return { label: "Failure", value: `${outcome.error.tag}: ${outcome.error.message}` }
  if (outcome._tag === "interrupted") return { label: "Interrupted", value: outcome.by }
  if (outcome._tag === "accepted") return { label: "Accepted", value: outcome.note }
  if (outcome._tag === "success") return { label: "Result", value: JSON.stringify(outcome.output) ?? "null" }
  return { label: "Attempt", value: String(attemptValue.n) }
}

const groupEvents = (group: Group): ReadonlyArray<Omit<WfEvent, "n">> => {
  if (group.kind === "clock")
    return [
      {
        at: group.start,
        kind: "clock set",
        group: group.id,
        key: { label: "Summary", value: group.summary ?? group.name },
        fields: { name: group.name, duration: "2m 12s" }
      },
      ...(group.end === null
        ? []
        : [
            {
              at: group.end,
              kind: "clock fired" as const,
              group: group.id,
              key: { label: "Clock", value: group.name },
              fields: { name: group.name }
            }
          ])
    ]
  if (group.kind === "deferred")
    return [
      {
        at: group.start,
        kind: "deferred awaited",
        group: group.id,
        key: { label: "Summary", value: group.summary ?? group.name },
        fields: { name: group.name, token: "wf_tok_3f9a…" }
      }
    ]
  return [
    {
      at: group.start,
      kind: "scheduled",
      group: group.id,
      key: { label: "Step", value: group.name },
      fields: { name: group.name, input: group.input, policy: group.policy }
    },
    ...group.attempts.flatMap((attemptValue): ReadonlyArray<Omit<WfEvent, "n">> => [
      {
        at: attemptValue.startedAt ?? attemptValue.scheduledAt,
        kind: "attempt started",
        group: group.id,
        key: { label: "Attempt", value: `${attemptValue.n} · ${attemptValue.reason} · boot ${attemptValue.boot}` },
        fields: { attempt: attemptValue.n, reason: attemptValue.reason, boot: attemptValue.boot }
      },
      ...(attemptValue.endedAt === null
        ? []
        : [
            {
              at: attemptValue.endedAt,
              kind:
                attemptValue.outcome._tag === "failure" || attemptValue.outcome._tag === "interrupted"
                  ? ("attempt failed" as const)
                  : attemptValue.outcome._tag === "accepted"
                    ? ("accepted failure" as const)
                    : ("completed" as const),
              group: group.id,
              key: keyOf(group, attemptValue),
              fields: { attempt: attemptValue.n, outcome: attemptValue.outcome }
            }
          ])
    ])
  ]
}

const numbered = (events: ReadonlyArray<Omit<WfEvent, "n">>): ReadonlyArray<WfEvent> =>
  events.toSorted((a, b) => a.at - b.at).map((event, index) => ({ ...event, n: index + 1 }))

export const review: Execution = {
  id: "90579c2f1b016191999216ebfd00200e",
  workflow: "Review",
  status: "waiting",
  startedAt: at(0),
  endedAt: null,
  trigger: "nightly review (cron 0 2 * * *)",
  boot: bootB,
  boots: [
    { id: bootA, from: at(0), to: at(190) },
    { id: bootB, from: at(196), to: null }
  ],
  currentDetails: "Waiting for a comment, a merge or a close on **PR #41**. 3 check-ins left, next in 22h.",
  input: {
    repo: "sth/sth-life",
    forge: "gitea",
    model: "gpt-6-astra",
    checkIns: 3,
    requestId: "review:sth/sth-life@2026-11-02"
  },
  groups: reviewGroups,
  events: numbered([
    { at: at(0), kind: "started", key: { label: "Trigger", value: "nightly review" }, fields: { boot: bootA } },
    ...reviewGroups.flatMap(groupEvents),
    {
      at: at(190),
      kind: "server restarted",
      key: { label: "Boot", value: `${bootA} stopped answering` },
      fields: { boot: bootA }
    },
    {
      at: at(196),
      kind: "resumed",
      key: { label: "Boot", value: `${bootB} picked the run up from its journal` },
      fields: { boot: bootB }
    }
  ]),
  result: undefined
}

export const now = at(530)

const sagaFailure: Failure = {
  tag: "SoldOut",
  message: "no cars left at YVR for those dates",
  kind: "failure",
  retryable: false,
  detail: { status: 409 }
}

export const saga: ReadonlyArray<Group> = [
  {
    id: "flight",
    kind: "activity",
    name: "book flight",
    status: "done",
    start: at(0),
    end: at(2),
    attempts: [
      attempt({ n: 1, scheduledAt: at(0), endedAt: at(2), outcome: { _tag: "success", output: { pnr: "QX7Y2B" } } })
    ]
  },
  {
    id: "hotel",
    kind: "activity",
    name: "book hotel",
    status: "done",
    start: at(2.1),
    end: at(5),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(2.1),
        endedAt: at(3),
        outcome: {
          _tag: "failure",
          error: { tag: "UpstreamError", message: "hotel api answered 503", kind: "failure", retryable: true }
        }
      }),
      attempt({
        n: 2,
        scheduledAt: at(4),
        endedAt: at(5),
        outcome: { _tag: "success", output: { confirmation: "H-88213" } }
      })
    ]
  },
  {
    id: "car",
    kind: "activity",
    name: "book car",
    status: "failed",
    start: at(5.1),
    end: at(6),
    attempts: [
      attempt({ n: 1, scheduledAt: at(5.1), endedAt: at(6), outcome: { _tag: "failure", error: sagaFailure } })
    ]
  },
  {
    id: "undo-hotel",
    kind: "compensation",
    name: "cancel hotel",
    compensates: "hotel",
    status: "done",
    start: at(6.1),
    end: at(7.4),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(6.1),
        endedAt: at(7.4),
        outcome: { _tag: "success", output: { cancelled: "H-88213" } }
      })
    ]
  },
  {
    id: "undo-flight",
    kind: "compensation",
    name: "cancel flight",
    compensates: "flight",
    status: "done",
    start: at(7.5),
    end: at(9),
    attempts: [
      attempt({
        n: 1,
        scheduledAt: at(7.5),
        endedAt: at(9),
        outcome: { _tag: "success", output: { refunded: "QX7Y2B" } }
      })
    ]
  }
]

export const sagaRange = { start: at(0), end: at(9.2) }

export const defect: Failure = {
  tag: "TypeError",
  message: "Cannot read properties of undefined (reading 'authorization')",
  kind: "defect",
  retryable: true,
  stack:
    "TypeError: Cannot read properties of undefined (reading 'authorization')\n    at parseCharge (src/gateway.ts:88:31)\n    at chargeCard (src/activities.ts:52:10)"
}

export const pendingRetry: Group = {
  id: "charge",
  kind: "activity",
  name: "charge card",
  input: { amount: 1204, currency: "CAD", idempotencyKey: "fake-idempotency-key" },
  policy: { maxAttempts: 10, backoff: "12s × 1.5, up to 40s", retryOn: "5xx, 429, network errors" },
  status: "retrying",
  start: at(0),
  end: null,
  attempts: [
    attempt({
      n: 1,
      scheduledAt: at(0),
      endedAt: at(1),
      outcome: {
        _tag: "failure",
        error: {
          tag: "UpstreamError",
          message: "gateway answered 503: the service is draining for a deploy",
          kind: "failure",
          retryable: true,
          detail: { status: 503 }
        }
      }
    }),
    attempt({
      n: 2,
      scheduledAt: at(13),
      endedAt: at(13.4),
      outcome: {
        _tag: "failure",
        error: {
          tag: "NetworkError",
          message: "gateway/charges: ECONNRESET (socket hang up)",
          kind: "failure",
          retryable: true
        }
      }
    }),
    attempt({ n: 3, scheduledAt: at(31.4), endedAt: at(31.5), outcome: { _tag: "failure", error: defect } }),
    attempt({
      n: 4,
      scheduledAt: at(58.5),
      endedAt: at(58.6),
      outcome: { _tag: "failure", error: rateLimited },
      nextRetryAt: at(84)
    })
  ]
}

export const pendingNow = at(80)

export const agentTurns: ReadonlyArray<Turn> = [
  {
    role: "user",
    text: "Review sth/sth-life against its AGENTS.md. Fix what is small and safe; write docs/reviews/architecture-2026-11-02.md.",
    ms: 0
  },
  {
    role: "model",
    text: "I'll start with AGENTS.md and the layout it describes, then check each package against it.",
    ms: 6200
  },
  { role: "tool call", tool: "read", text: "AGENTS.md", ms: 40 },
  { role: "tool result", tool: "read", text: "# sth-life … (412 lines)", ms: 0 },
  { role: "tool call", tool: "bash", text: "bun run typecheck", ms: 2100 },
  { role: "tool result", tool: "bash", text: "src/app.ts(14,3): error TS2322 …", ms: 0, failed: true },
  {
    role: "wait",
    text: "Out of tokens: ChatGPT usage limit. Durable clock set for 2m 12s; the conversation carries on afterwards.",
    ms: 132000
  },
  {
    role: "model",
    text: "Carrying on from where I stopped. The type error is a stale field; I'll fix it and note it in the review.",
    ms: 4100
  },
  { role: "tool call", tool: "edit", text: "src/app.ts: amount: number", ms: 30 },
  { role: "model", text: "Done. Wrote the review and opened a pull request.", ms: 3900 }
]

export const agentFacts: ReadonlyArray<string> = [
  "gpt-6-astra",
  "28 turns",
  "28 tool calls, 1 failed",
  "812k in · 22k out · 612k cached",
  "$1.5411",
  "1 wait for tokens"
]

export const related: ReadonlyArray<RelatedRun> = [
  { depth: 0, name: "Review", id: "90579c2f1b01", status: "waiting", note: "this run" },
  { depth: 1, name: "Change", id: "1c7e02aa94d0", status: "running", note: "started by the review's PR comment" },
  { depth: 2, name: "Inspect", id: "77ab0c3e2f19", status: "done", note: "child" },
  { depth: 1, name: "Label", id: "e01f9d24c3b7", status: "failed", note: "child, 2 attempts" }
]
