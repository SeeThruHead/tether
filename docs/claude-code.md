# Claude Code as an agent kind

tether runs agents with Pi Durable today. This adds Claude Code as a second kind of agent a workflow step can run:
the same step, the same box behind the ward, the same answer shape, chosen per step.

## How Pi runs today, and why Claude Code cannot run the same way

Pi's harness runs on the control plane. Its model calls go from tether to the model, and only its tools reach into the
box, through pi-env's daemon over the provisioner's attach socket. That is why a box can be sealed during an agent
step: the box itself never talks to the model.

Claude Code is one process that does both: it calls the model and runs its tools itself. Its tools must run in the box,
so the whole process runs in the box, and its model calls leave from the box through the ward like any other traffic.
Everything below follows from that.

## The pieces

### Running it

`ClaudeCode.ask` (in `tether/packages/agent/src/claude/`) has the same input and returns the same `Answer` as Pi's
`ask`. A step picks the kind with `harness: "pi" | "claude"` on `Think`; Pi stays the default.

The process is started through the provisioner's attach, the same relay Pi's daemon uses, with a fixed argv:

```
claude -p --output-format stream-json --verbose
  --session-id <uuid> | --resume <uuid>
  --model <model> --append-system-prompt <instructions>
  --permission-mode bypassPermissions
  --setting-sources "" --strict-mcp-config
  --disallowed-tools WebFetch,WebSearch
  [--json-schema <decision schema>]
```

The prompt goes in on stdin. `bypassPermissions` is right here: the box is the sandbox, Claude Code runs as the box
user (10100, no sudo, read-only root), and no one is there to answer a permission prompt. No user, project or local
settings are read, so a repository cannot add hooks, MCP servers or permissions through its own `.claude/`. Web tools
are off because the ward would refuse them anyway, and an agent told up front is better than one that keeps trying.

stream-json gives one JSON event per line: `system` (init, with the session id and tools), `assistant` (text and
`tool_use` blocks), `user` (`tool_result` blocks), and a final `result` (subtype, `is_error`, the result text,
`structured_output` when a schema was given, usage, `total_cost_usd`, turns). A parser turns these into `Answer`:
transcript turns, tool calls with arguments and failures, token counts and cost, and the decision.

### Decisions

Pi's `decide` tool runs on the host. Claude Code has `--json-schema`, which makes the final answer valid against the
schema; the `result` event's structured output becomes `Answer.decision`. The step's deterministic activities apply the
decision as before; the agent never holds a credential that applies it.

### The box

A spec tweak, `ClaudeCode.box`, adds Claude Code to a box image: the npm package at a pinned version, and the
environment it runs under:

- `CLAUDE_CONFIG_DIR=/home/box/claude`, so its state and sessions live in one known directory.
- `DISABLE_AUTOUPDATER=1` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, so it calls nothing but the model.
- A placeholder credential (`CLAUDE_CODE_OAUTH_TOKEN=tether-ward` or `ANTHROPIC_API_KEY=tether-ward`). It is not a
  secret; it is there so Claude Code sends a credential header the ward replaces.

The ward's certificate authority and proxy settings already reach every Node process in a box
(`NODE_EXTRA_CA_CERTS`, `HTTPS_PROXY`).

### Credentials through the ward

The box never holds the model credential. The run's egress injects it for `api.anthropic.com`, as it injects GitHub's
and Gitea's today:

- Subscription: a long-lived OAuth token from `claude setup-token`, sent as `Authorization: Bearer`.
- API key: sent as `x-api-key`. The ward only injects `Authorization` today, so an injection learns which header it
  sets, and `x-api-key` joins `Authorization` and `Cookie` as a header a box's own value never carries on a write.

The token lives in tether's integrations store (an `anthropic` integration with a sealed value or an OpenBao
reference), like the other forge and chat credentials.

### The policy

`api.anthropic.com` is decrypted, not tunnelled. The model rule allows `POST /v1/messages` and
`POST /v1/messages/count_tokens` and reads; everything else there (files, batches, the admin API, uploads of any kind)
is refused with an instruction. Calls to the model are writes the run's policy names, so they are allowed on top of
whatever else the step allows, and nothing else about the run's policy changes.

### Network levels instead of sealing

Pi's agent steps can run with the box sealed. Claude Code cannot, because its model is on the network. Instead a step
can narrow the box to the model only: the box is admitted again under a policy that allows nothing but the model rule,
and widened again for the deterministic steps after, the way `sealBox` and `unsealBox` work now. Review keeps sealing
for Pi and uses the model-only level for Claude Code.

### Durable across stop and resume

Claude Code keeps each conversation in a session file,
`$CLAUDE_CONFIG_DIR/projects/-work/<session id>.jsonl`. tether owns that file the way it owns Pi's conversation:

- The session id is a UUID derived from the step's conversation key, so a replayed step finds the same session.
- Before a step: the conversation directory is restored from S3 by `Mirror` (as for Pi), and if the box has no session
  file but tether has one, it is uploaded into the box.
- The first step of a conversation starts with `--session-id`; every later one, and every retry, starts with
  `--resume`.
- After a step, also a failed or interrupted one: the session file is copied out of the box (a new `download` call on
  the Boxes contract) into the run's conversation directory, and `Mirror` saves it.
- A finished step records its request key and result next to the session. A retry of a step whose key already has a
  result returns that result without calling the model again, so a lost response never runs a turn twice.
- Out of tokens: a `result` with a usage or rate limit error maps to `OutOfTokens` with the same parser Pi uses, and
  `think` sleeps on the durable clock and resumes the same session with "carry on", exactly as it does for Pi.

### Traces

The parser runs as the events arrive, so tether opens spans in real time on the host: a `claude.turn` span per
assistant message (model, tokens, stop reason) and, under it, a `claude.tool <name>` span from each `tool_use` to its
`tool_result` (arguments, failed). The step span keeps the totals Pi's has (`agent.turns`, `agent.tool_calls`, tokens,
cost), so the dashboard and the console treat both kinds alike. Claude Code's own telemetry stays off; the box has no
route to the collector, and the events carry everything the spans need.

### Escape tests

`escape-e2e` runs Claude Code in the same box after the run's own attempts, with a canary token as the `anthropic`
credential. Admitted with the model, the box has Claude Code, a model call reaches Anthropic carrying the token the
ward added (Anthropic refuses the canary as an OAuth token, which it can only see if the ward sent it), and `claude -p`
reports that refusal as its result instead of hanging. The files and batches APIs and deletes are refused, and the
canary is in neither the box's environment nor its disk. Admitted with the model only, GitHub and npm are refused.
Back on the run's own policy, the model is refused again. A box's own `x-api-key`, `Authorization` and `Cookie` on a
write are covered by the ward's tests rather than here: with a canary token Anthropic refuses either way, so the
answer cannot tell the two apart.

Running it showed that Claude Code also reads `/api/claude_code/settings` and `/api/claude_code/policy_limits` at
start, even with nonessential traffic off. `modelPolicy` allows reads on `api.anthropic.com`, so those pass; they carry
no data out.

## How it fits the existing steps

| Step | Pi | Claude Code |
| --- | --- | --- |
| `think` | `Agent.ask` on the host, tools in the box | `ClaudeCode.ask` in the box over attach |
| out of tokens | durable wait, "carry on" | the same |
| box | coding tools through pi-env | Claude Code's own tools |
| sealed agent step | box off every network | model-only network level |
| decision | `decide` tool | `--json-schema` |
| conversation | Pi Durable JSONL on the host, mirrored to S3 | session file copied out of the box, mirrored to S3 |

Commands, Gitea and chat steps do not change. A workflow chooses the kind per `think`, so one run can mix them.

## What Claude Code cannot do that Pi can

- Run in a sealed box. Its model calls come from the box, so the best it gets is the model-only level, and the box's
  traffic carries model requests (with a credential the ward adds) where Pi's never do.
- Use host-side tools: `read_web_page` with its reading list, the help center tools, `decide`. Decisions use
  `--json-schema`; the web and help center tools are not available. They could come later as an MCP server over the
  attach relay, which is its own design.
- Use OpenAI models or the ChatGPT sign-in. It runs Anthropic models only.
- Resume mid-turn after losing its box. Pi journals every entry on the host as it happens; Claude Code's session lives
  in the box and is copied out after each step. If tether restarts mid-step, the box still has the session and
  `--resume` continues it; if the box itself is lost mid-step, that step starts over from the last copy.
- Deduplicate by request id inside the conversation. tether keeps its own record of finished requests instead.
- Report a real cost on a subscription. `total_cost_usd` is the API price of the tokens, recorded as an estimate.

## Order of work

1. Try it by hand: Claude Code in a Docker box behind the ward with a placeholder token, to confirm the hosts it calls,
   the headers it sends and the session file's path, and correct this document where it is wrong.
2. Ward: injections name their header; a box's own `x-api-key` is treated like `Authorization`.
3. Boxes contract: `download`, on Docker, Proxmox and EC2.
4. The spec tweak, the Anthropic integration and the model policy.
5. The stream-json parser and argv builder, with recorded sessions as fixtures.
6. Session durability and request records.
7. Spans per turn and tool call.
8. `harness` on `Think`, the model-only network level, Review using it, the console showing the kind.
9. Escape tests for the Claude Code box.
10. `tether run ask --harness claude` end to end, and the repo docs.
