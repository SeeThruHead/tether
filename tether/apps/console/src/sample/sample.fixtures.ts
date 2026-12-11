import type { AttemptView, RunDetail, RunSummary, StepView } from "@tether/client"

export const now = Date.parse("2026-11-01T14:30:00Z")

const minutes = (n: number) => n * 60_000

const run = (overrides: Partial<RunSummary> & { readonly id: string }): RunSummary => ({
  workflow: "Thread",
  trigger: "slack",
  status: "done",
  startedAt: now - minutes(30),
  endedAt: now - minutes(29),
  steps: 5,
  cost: 0.0123,
  resumes: 0,
  latest: "finished: done",
  summary: "The 12-seat Team price is $313.20 before tax.",
  ...overrides
})

export const runs: ReadonlyArray<RunSummary> = [
  run({
    id: "fb3e5d3d5a36e78f92737d62814c0450",
    workflow: "Change",
    trigger: "slack",
    status: "running",
    startedAt: now - minutes(44),
    endedAt: null,
    steps: 16,
    cost: 0.0555,
    latest: "waiting: round 2: for review on #2, or a reminder in 1d",
    summary: ""
  }),
  run({
    id: "c7324a9193868ee5a915c5b8411a9b8d",
    workflow: "Triage",
    trigger: "jira",
    startedAt: now - minutes(41),
    endedAt: now - minutes(40),
    steps: 8,
    cost: 0.0159,
    resumes: 1,
    summary: "labels: bug, pricing, reproduced, fix-ready"
  }),
  run({
    id: "4c1373fe02c4c3663696805eedad0047",
    workflow: "Thread",
    trigger: "slack",
    status: "running",
    startedAt: now - minutes(48),
    endedAt: null,
    steps: 12,
    cost: 0.0366,
    resumes: 2,
    latest: "waiting: turn 3: for a reply in the thread, or until the check-in in 1d",
    summary: ""
  }),
  run({
    id: "52c2d3effad32ecf1a93bb503ffa52a1",
    workflow: "Thread",
    trigger: "intercom",
    startedAt: now - minutes(48),
    endedAt: now - minutes(44),
    steps: 9,
    cost: 0.0009,
    summary: "Hi Priya! Team is $29 per seat per month…"
  }),
  run({
    id: "43fceb151da22508557dd0583e1528d8",
    workflow: "Triage",
    trigger: "jira",
    status: "failed",
    startedAt: now - minutes(42),
    endedAt: now - minutes(42) + 4000,
    steps: 3,
    cost: null,
    resumes: 1,
    summary: "agent failed: could not rename tether-pool-0",
    latest: "failed: agent failed"
  }),
  run({
    id: "457c58088903c6de3f4075f690371d94",
    workflow: "Label",
    trigger: "github",
    startedAt: now - minutes(90),
    endedAt: now - minutes(90) + 12_000,
    steps: 7,
    cost: 0.0055,
    summary: "labels: docs, tests"
  }),
  run({
    id: "9a5ffe11029c314a8a5bd589b95d521f",
    workflow: "Inspect",
    trigger: "cli",
    startedAt: now - minutes(120),
    endedAt: now - minutes(120) + 1_400,
    steps: 6,
    cost: null,
    summary: "83d0b75 A tiny cart library to practise on"
  })
]

const step = (name: string, start: number, ms: number, overrides: Partial<StepView> = {}): StepView => ({
  name,
  status: "done",
  ms,
  detail: `${name} done`,
  output: null,
  startedAt: start,
  attempts: 1,
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  spanId: "00f067aa0ba902b7",
  ...overrides
})

const attempt = (
  stepName: string,
  n: number,
  startedAt: number,
  endedAt: number | null,
  overrides: Partial<AttemptView> = {}
): AttemptView => ({
  step: stepName,
  n,
  reason: "first",
  input: null,
  startedAt,
  endedAt,
  boot: "40582aa1",
  status: "done",
  output: null,
  failure: null,
  ...overrides
})

const transcript = (start: number, ms: number) =>
  JSON.stringify({
    _tag: "answered",
    answer: {
      text: "Reproduced with a failing test; total() now sums integer cents.",
      cost: 0.0159,
      transcript: [
        {
          role: "user",
          text: "SHOP-504103: Mid-month upgrade in February charged the wrong amount",
          tool: "",
          failed: false,
          at: start,
          ms: 0
        },
        { role: "model turn", text: "", tool: "", failed: false, at: start + ms * 0.02, ms: ms * 0.12 },
        {
          role: "tool call",
          text: '{\n  "path": "/work/repo/src/proration.ts"\n}',
          tool: "read",
          failed: false,
          at: start + ms * 0.14,
          ms: ms * 0.02
        },
        {
          role: "tool result",
          text: "export const DAYS_IN_PERIOD = 30",
          tool: "read",
          failed: false,
          at: start + ms * 0.16,
          ms: 0
        },
        { role: "model turn", text: "", tool: "", failed: false, at: start + ms * 0.17, ms: ms * 0.15 },
        {
          role: "tool call",
          text: '{\n  "path": "/work/repo/test/billing.test.ts"\n}',
          tool: "edit",
          failed: false,
          at: start + ms * 0.32,
          ms: ms * 0.02
        },
        { role: "tool result", text: "edited", tool: "edit", failed: false, at: start + ms * 0.34, ms: 0 },
        {
          role: "tool call",
          text: '{\n  "command": "cd /work/repo && bun test"\n}',
          tool: "bash",
          failed: false,
          at: start + ms * 0.35,
          ms: ms * 0.08
        },
        {
          role: "tool result",
          text: "1 fail: expected 4250, got 3967",
          tool: "bash",
          failed: true,
          at: start + ms * 0.43,
          ms: 0
        },
        { role: "model turn", text: "", tool: "", failed: false, at: start + ms * 0.44, ms: ms * 0.18 },
        {
          role: "tool call",
          text: '{\n  "path": "/work/repo/src/proration.ts"\n}',
          tool: "edit",
          failed: false,
          at: start + ms * 0.62,
          ms: ms * 0.02
        },
        { role: "tool result", text: "edited", tool: "edit", failed: false, at: start + ms * 0.64, ms: 0 },
        {
          role: "tool call",
          text: '{\n  "command": "cd /work/repo && bun test"\n}',
          tool: "bash",
          failed: false,
          at: start + ms * 0.65,
          ms: ms * 0.07
        },
        { role: "tool result", text: "13 pass", tool: "bash", failed: false, at: start + ms * 0.72, ms: 0 },
        {
          role: "assistant",
          text: "The divisor is always 30; February has 28 days.",
          tool: "",
          failed: false,
          at: start + ms * 0.73,
          ms: ms * 0.25
        }
      ]
    }
  })

const t0 = now - minutes(41)

const f0 = now - minutes(42)

export const failed: RunDetail = {
  run: runs[4] ?? run({ id: "z" }),
  input: JSON.stringify({ requestId: "jira:SHOP-504099", key: "SHOP-504099", model: "gpt-6-sol" }),
  output: null,
  error: "agent failed: could not rename tether-pool-0 to tether-43fceb151da2: the container name is already in use",
  traceId: "6cf92f3577b34da6a3ce929d0e0e4738",
  steps: [
    step("read issue", f0, 12),
    step("open box", f0 + 100, 1400, { detail: "tether-43fceb151da2 taken warm from the pool" }),
    step("run the tests", f0 + 1500, 90, {
      status: "accepted",
      detail: "exit 1: 1 fail",
      output: JSON.stringify({ exitCode: 1, stdout: "1 fail", stderr: "" })
    }),
    step("agent", f0 + 1600, 2400, {
      status: "failed",
      attempts: 2,
      detail: "could not rename tether-pool-0 to tether-43fceb151da2"
    })
  ],
  attempts: [
    attempt("read issue", 1, f0, f0 + 12, { output: JSON.stringify({ key: "SHOP-504099" }) }),
    attempt("open box", 1, f0 + 100, f0 + 600, {
      status: "failed",
      failure: {
        tag: "SandboxError",
        message: "could not reach the box network: connection reset",
        kind: "failure",
        detail: { action: "start box tether-43fceb151da2" },
        stack: null
      }
    }),
    attempt("open box", 2, f0 + 900, f0 + 1500, { reason: "retry", output: JSON.stringify({ reused: true }) }),
    attempt("run the tests", 1, f0 + 1500, f0 + 1590, {
      status: "accepted",
      input: JSON.stringify({ box: "tether-43fceb151da2", command: "cd repo && bun test", mayFail: true }),
      output: JSON.stringify({ exitCode: 1, stdout: "1 fail", stderr: "" })
    }),
    attempt("agent", 1, f0 + 1600, null, {
      status: "interrupted",
      input: JSON.stringify({ model: "gpt-6-sol", prompt: "Triage SHOP-504099" }),
      failure: {
        tag: "Interrupted",
        message: "server process 40582 stopped before this attempt finished",
        kind: "interrupt",
        detail: null,
        stack: null
      }
    }),
    attempt("agent", 2, f0 + 3600, f0 + 4000, {
      reason: "restart",
      boot: "649d537b",
      status: "failed",
      failure: {
        tag: "SandboxError",
        message: "could not rename tether-pool-0 to tether-43fceb151da2: the container name is already in use",
        kind: "failure",
        detail: { action: "rename tether-pool-0" },
        stack:
          "SandboxError: could not rename tether-pool-0\n    at rename (packages/sandbox/src/docker/DockerRuntime.ts:280:9)"
      }
    })
  ],
  events: [
    { at: f0, kind: "started", detail: "triggered by jira" },
    { at: f0 + 1700, kind: "crash drill", detail: "killed the tether server (pid 40582) with kill -9" },
    {
      at: f0 + 3600,
      kind: "resumed",
      detail: "a new server process (boot 649d537b) picked the run up from its journal"
    },
    { at: f0 + 4000, kind: "failed", detail: "agent failed: could not rename tether-pool-0" }
  ]
}

export const crashed: RunDetail = {
  run: runs[1] ?? run({ id: "x" }),
  input: JSON.stringify({ requestId: "jira:SHOP-504103", key: "SHOP-504103", model: "gpt-6-sol" }),
  output: JSON.stringify({ priority: "High", labels: ["bug", "pricing", "reproduced", "fix-ready"], fixed: true }),
  error: null,
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  steps: [
    step("read issue", t0, 9),
    step("open box", t0 + 100, 1500, { detail: "tether-c7324a919386 taken warm from the pool" }),
    step("clone", t0 + 1700, 556, { output: JSON.stringify({ exitCode: 0, stdout: "cloned", stderr: "" }) }),
    step("agent", t0 + 2300, 30_109, {
      attempts: 2,
      detail: "7 turns, 10 tool calls, $0.0159",
      output: transcript(t0 + 2300, 30_109)
    }),
    step("collect the patch", t0 + 33_000, 175),
    step("run the tests on the patch", t0 + 33_200, 131, {
      output: JSON.stringify({ exitCode: 0, stdout: "13 pass\n0 fail", stderr: "" })
    }),
    step("update issue", t0 + 33_400, 6, { detail: "set High, labels bug, pricing, reproduced, fix-ready" }),
    step("close box", t0 + 33_500, 600)
  ],
  attempts: [],
  events: [
    { at: t0, kind: "started", detail: "triggered by jira" },
    { at: t0 + 2300, kind: "agent", detail: "agent works in box tether-c7324a919386 with read, write, edit and bash" },
    { at: t0 + 7000, kind: "crash drill", detail: "killed the tether server (pid 52511) with kill -9" },
    {
      at: t0 + 11_000,
      kind: "resumed",
      detail: "a new server process (boot 83f603de) picked the run up from its journal"
    },
    { at: t0 + 34_200, kind: "finished", detail: "done" }
  ]
}

const w0 = now - minutes(44)

export const waiting: RunDetail = {
  run: runs[0] ?? run({ id: "y" }),
  input: JSON.stringify({
    requestId: "slack:C0ENG:504088.000",
    owner: "sth",
    repo: "acme-billing",
    request: "proration assumes 30 days"
  }),
  output: null,
  error: null,
  traceId: "5cf92f3577b34da6a3ce929d0e0e4737",
  steps: [
    step("open box 1", w0, 250, { detail: "taken warm from the pool" }),
    step("check out 1", w0 + 300, 810),
    step("agent 1", w0 + 1200, 34_643, {
      detail: "7 turns, 8 tool calls, $0.0230",
      output: transcript(w0 + 1200, 34_643)
    }),
    step("push 1", w0 + 36_000, 927, { detail: "413a78f Prorate using the customer's actual billing period" }),
    step("open pull request", w0 + 37_000, 365, { detail: "opened #2" }),
    step("read reviews 1", w0 + minutes(1) + 23_000, 5, { detail: "1 new" }),
    step("open box 2", w0 + minutes(1) + 24_000, 540),
    step("agent 2", w0 + minutes(1) + 25_000, 45_931, {
      detail: "7 turns, 7 tool calls, $0.0325",
      output: transcript(w0 + minutes(1) + 25_000, 45_931)
    }),
    step("reply to review 1", w0 + minutes(2) + 12_000, 56, { detail: "commented on #2" }),
    step("agent 3", now - 14_000, 0, { status: "running", detail: "running" })
  ],
  attempts: [],
  events: [
    { at: w0, kind: "started", detail: "triggered by slack" },
    {
      at: w0 + 37_400,
      kind: "pull request",
      detail: "sth/acme-billing#2 https://gitea.sthloc.vip/sth/acme-billing/pulls/2"
    },
    { at: w0 + 37_500, kind: "waiting", detail: "round 1: for review on #2, or a reminder in 1d" },
    { at: w0 + minutes(1) + 23_000, kind: "message", detail: "qa-reviewer Two things before I approve…" },
    { at: w0 + minutes(2) + 13_000, kind: "waiting", detail: "round 2: for review on #2, or a reminder in 1d" },
    { at: now - 15_000, kind: "message", detail: "sth: please also handle leap years" }
  ]
}
