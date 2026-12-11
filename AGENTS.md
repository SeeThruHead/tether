# tether

Durable agents and the boxes they work in. It holds the devbox layer and a CLI over it, sandboxes described as
composable specs, the ward (the proxy every sandbox's traffic passes through, which enforces a run's policy and tells
the agent what to do instead), and a server that runs Effect workflows whose steps are fixed commands, Gitea and chat
calls, and Pi Durable agents working inside a box.

## Commands

Every command is a package.json script; moon tasks wrap them with inputs for caching. Never invoke a tool binary
directly.

- `bun run check`: format check, lint, typecheck and tests for every project (`moon run :check`).
- `bun run setup`: install the git hooks. Typecheck runs on tsrs and lint's type-aware rules on `tsrs --lint`, both
  through the `effect-tsgo` wrapper (`effect-tsgo tsrs`, `effect-tsgo --tsrs-lint oxlint`), so nothing in
  `node_modules` is patched. `@effect/tsgo` is pinned exactly and decides which tsrs runs; its README lists the oxlint
  versions it supports.
- `bun run --cwd tether/apps/cli tether box --help`: the devbox CLI. Commands that reach boat need `BOAT_API_KEY`.
- `GITHUB_TOKEN=$(gh auth token) bun run --cwd provisioner/apps/demo ward-demo [--fresh]`: starts a Docker sandbox behind the
  ward and runs reads, a push to main, `gh pr create` and an unlisted host through it, printing each decision. Needs
  Docker; writes the ward's certificate authority to `~/.local/state/tether/ward`.
- `deploy/floci/up.sh`, then `source deploy/floci/env.sh` and `bun run --cwd provisioner/apps/demo aws-demo --port 7701`
  or `bun run --cwd tether/apps/server aws-e2e`: the AWS runtime against Floci, a local AWS emulator (EC2 instances are
  Docker containers, security groups are enforced). `aws-e2e` checks the whole path: journal on RDS with its address in
  Secrets Manager, an EC2 box behind the ward, Pi's conversation in S3 across a box stop and resume, teardown.
  `docs/aws.md` has the design, the real-account setup and the costs.
- `bun run --cwd tether/apps/server escape-e2e`: opens two real boxes on Docker behind a real ward with a run's policy
  and fake credentials, checks a run can still install from npm, download from bun.sh and read GitHub, then tries
  everything a hostile agent would (direct internet, DNS, the host, the provisioner, metadata, the other box, root,
  writes outside its directories, credentials, unlisted hosts and ports, mutations and uploads, forged tokens, thousands
  of processes, more memory than its limit) and fails if any gets through. Then it runs Claude Code in the box under
  the model levels: the model call carries the ward's token, Anthropic's files, batches and deletes are refused, the
  token never appears in the box, a model-only box reaches nothing else, and the model is refused once the run's
  policy is back. Needs Docker; the ward listens on 7701, the one host port STHDEV's firewall opens to Docker bridges.

Hooks: pre-commit runs typecheck, lint and format check on affected projects; commit-msg rejects AI attribution;
pre-push runs the affected tests.

Coverage is measured on every test run against a bar of 100% (each `vitest.config.ts`'s `bar`), but a file under the
bar never fails a task, locally or in CI. `coverageWarning` (`tooling/lint/coverage.ts`, imported by path, never as a package) prints the files and
metrics under it after the tests, and a `::warning::` line per file when `CI=true`, so the Actions run shows it. Raise
the coverage of what it names when you touch that code. A failing test still fails.

## Running the server locally

- `docker compose -f deploy/local/compose.yaml up -d --wait`: Postgres on 5433 (the workflow journal) and Grafana's
  otel-lgtm on 3300 (Grafana), 4318 (OTLP). The dashboard is `deploy/local/grafana/tether.json`, uid `tether`.
- `deploy/local/server.sh`: the server on 7700 and the ward on 7701. It reads `GITHUB_TOKEN` (or `gh auth token`),
  the Gitea bot token from `~/.config/gitea/tether-bot-token`, the hook secret from `~/.config/tether/hook-secret`,
  and Slack and Discord tokens from `~/.config/tether/{slack-bot-token,slack-app-token,discord-token}` when present.
  Model credentials (Sign in with ChatGPT) live in `~/.config/tether/credentials.json`; Pi's conversations in
  `~/.local/state/tether/agent/<execution id>`.
- `bun run --cwd tether/apps/cli tether run inspect --repo <git url>`: clone, count and test in a fresh box, no model.
- Boxes are Docker containers unless `TETHER_PROVISIONER=pve`, which makes them VMs on pve1. That needs
  `TETHER_PVE_TOKEN` (the `tether@pve!tether` API token), `~/.config/tether/pve-ca.pem` (pve1's CA),
  `~/.config/tether/box-key{,.pub}` (the SSH key boxes trust), `TETHER_PVE_WARD` (the ward's address on the LAN, which
  must be reachable from the VMs) and `TETHER_PVE_SOURCE` (the address tether connects to boxes from).
  `TETHER_BOX_CPUS` and `TETHER_BOX_MEMORY_GIB` size every box. pve1's side is set up by the homelab repo's
  `hosts/pve1/tether-boxes/setup.sh`. Bun on the Mac cannot reach pve1 (macOS refuses it the local network), so the
  Proxmox runtime runs from the homelab.
- `TETHER_PROVISIONER=aws` makes boxes EC2 instances (`docs/aws.md` lists the `TETHER_AWS_*` settings).
  `TETHER_STATE_BUCKET` mirrors Pi's conversations to S3 and `TETHER_SECRETS` names a Secrets Manager secret of
  settings read under the environment; both work with any provisioner.
- `bun run --cwd tether/apps/cli tether run ask --prompt "..." [--repo <git url>] [--model gpt-6-luna]`: an agent in a box.
- `bun run --cwd tether/apps/cli tether run label --pr <n>`: label a pull request on `sth/tether-playground`.
- `--request <id>` on any run returns the same execution instead of starting another, also after a server restart.
- `bun run --cwd tether/apps/cli tether run cancel --run <id> --reason "..."`: cancel a run that is still going
  (`src/Cancel.ts`). Every run is started through `startRun` (`Steps.ts`), which writes its row before the run id is
  handed out, so any id tether answers with can be cancelled. The first cancel of a run records it
  (`RunsRepo.cancelling`, one per run), waits until the workflow has started, and interrupts it with the engine's
  unsafe interrupt, which also cuts a run that is busy in a step rather than waiting; the
  engine starts no further activity once the interrupt is stored. The call answers once the run has ended, and refuses
  if it ended some other way first. A workflow finalizer (which runs only when a run
  ends for good, never on a restart) records it as `cancelled` and removes its box, and the console shows it as failed
  with "cancelled".

## Layout

Two projects, each with its own `apps/` and `packages/` so it can leave as its own repo, plus the monorepo's tooling:

- `provisioner/`: boxes on any infrastructure and the ward in front of them. It knows nothing about agents and imports
  nothing from the other projects; tether, developer boxes and agents on a laptop all use it.
- `tether/`: the durable agent framework (Effect workflows, Pi Durable, the provisioner), plus what is built on it in
  this repo for now: the workflows, adapters, chat front door, console and the fake world.
- `tooling/`: the lint plugin and the git hooks. Development tooling for the monorepo, never a dependency: a package
  only points its lint script at `tooling/lint/oxlintrc.json`.

There is no shared package. Projects share types by installing each other's packages, and only `tether/` installs from
`provisioner/`; lint enforces it. Package names all use the `@tether/` scope for now.

The workflow design system lives in its own repo, `sth/effect-workflow-ui`, and the console installs it as
`@effect-workflow/ui` from Gitea's npm registry (the scope is in `bunfig.toml`), pinned to an exact version. It ships its
source with StyleX intact, which the console's own StyleX plugin compiles; `effect`, `foldkit` and `@stylexjs/stylex`
are its exact peer dependencies, so the console keeps them on the same versions.

- `provisioner/packages/devbox`: `Devbox`, a provider-neutral service (create, get, list, stop, resume, fork, exec,
  authorizeSsh), and `BoatDevbox`, its boat.dev implementation over `BoatApi`, an HTTP client checked against boat's
  OpenAPI spec (`https://docs.boat.dev/openapi/boat-v1.yaml`). `@tether/devbox/testing` is an in-memory boat used by
  every test that needs one.
- `provisioner/packages/ward`: the policy and the proxy.
  - `Policy.ts`: a policy is data: hosts to decrypt, hosts to tunnel, and rules. `decide` is pure; deny wins over
    allow, and a call no rule mentions is denied with a message naming it. Rules take the run's context, so a message
    can say "push to tether/x".
  - `GitHub.ts`, `Git.ts`, `Http.ts`: matchers over decoded calls (GraphQL query or mutation by field, git pushes by
    ref, reads by method). `Git.refusal` answers a push in git's report format, so git prints the message as
    `remote:`.
  - `Ward.ts`: the service. One CONNECT listener for every box; `admit` gives a box its own TLS endpoint, signed by the
    ward's authority, and returns the proxy URL with the box's token. Allowed calls are forwarded with the real
    credential and the request's own content type; `decisions` streams every outcome.
  - `Connect.ts` reads the CONNECT head; `Exchange.ts` shapes forwarded headers and denials; `Certificates.ts` runs
    openssl.
- `provisioner/packages/sandbox`: `Spec` (a box described as data: base image, packages, env, files, setup; tweak with `pipe`),
  `Sandbox.make` and `Sandbox.layer` (finds or builds the image named by the spec's hash, admits the box to the ward,
  finds or starts the box by name), and `Runtime` with its Docker implementation (`attach` gives the argv that talks
  to a process in the box over stdio).
- `provisioner/packages/box`: generic building blocks for running something in a box, which tether is one user of (a CI runner or
  a task runner could be another). Three layers, each built with a pipe:
  - `Box`: what is inside. `Box.image(spec)` with `install`, `setup`, `env`, `file`, `readOnly` (paths it may not
    write) and `secret` (a secret written into the box as a file, for what a proxy cannot carry: database passwords,
    SSH keys, signing keys; delivered at start, never part of the image).
  - `Egress`: the proxy in front of it. `Egress.proxy` with `allow`, `tunnel`, `rules` (a ward `Policy`) and `inject`
    (a secret the proxy adds to the box's calls to a host on the way out; the box never has it).
  - `Environment`: where it runs. `Environment.make` with `egress` and `limits` (CPU and memory).
  `box.pipe(Environment.into(environment))` places a box, and `Environment.provision` starts it. Every layer carries
  what it needs from the provisioner in its type (`EgressProxy`, `Credentials`, `Limits`, `ReadOnlyPaths`,
  `SecretFiles`), so a provisioner that cannot meet one does not compile; a placed box built any other way is checked
  when it is provisioned and refused before it starts. `DockerProvisioner` is the Docker runtime, limits through
  `docker update` and secret files written with `docker exec`; it does not enforce read-only paths yet.
  `EgressProxy` lives in `provisioner/packages/sandbox`; `EgressProxy.ward` is tether's ward behind it. `makePveProvisioner` is
  the same on Proxmox: `PveRuntime` (`provisioner/packages/sandbox/src/pve`) makes each box a linked clone of a template built
  from its spec (a Debian 13 cloud image, `tether-base`, VM 9000 on pve1), reached over SSH as root with tether's
  key, behind a per-VM firewall that lets in tether's SSH and out only the ward (sealing turns that rule off and
  waits until it applies); limits are the VM's cores and memory, and secret files go in over SSH.
  `makeAwsProvisioner` is the same on EC2: `AwsRuntime` (`provisioner/packages/sandbox/src/aws`) bakes an AMI per spec on a
  builder instance and launches each box from it, tagged with its name, image and ward token; `Ec2` wraps the SDK and
  on startup imports the box key and reconciles three security groups (`tether-box`: in SSH from the control plane, out
  only the ward; `tether-sealed`: nothing out; `tether-build`: out anywhere, for bakes). Sealing moves a box between
  groups; limits pick the smallest instance type that fits (`instanceType`), stopping the box to change it.
- `tether/packages/agent`: `Agent`, Pi Durable as an Effect service. Each agent step opens a Harness over JSONL storage keyed
  by the workflow execution, so a resumed step continues the same conversation. Tools run in the box through pi-env's
  daemon, started with the argv the provisioner's attach gives; model calls stay on the host. `src/pi/Pi.ts` is the promise adapter (credentials
  file, login, the `decide` tool for structured answers). `Mirror` restores a conversation's directory from S3 before a
  step on a machine that has never seen it and saves it after every step, also a failed one; `Mirror.none` keeps it
  local.
- `provisioner/packages/client` (`@tether/provisioner-client`): the provisioner's public client, what other apps install
  to use it, like an SDK. `Boxes.ts` is the contract: the spec, size and proxy (host, port and the certificate
  authority to trust) as Schemas and the calls claim, find, exec, upload, download, resume, seal, unseal, rename,
  release and attach. download reads a file out of a box through exec and base64, on every runtime, and answers null
  when the box has no file there. claim builds or reuses the image named by the spec's hash, starts or reattaches the box, mints its ward token
  and points it at the proxy; the caller admits that token to its own ward. `BoxesClient` is the client over HTTP; its
  attach answers with an argv that runs `tools/attach.ts`, the relay in `Bridge.ts`, which carries a command's stdio
  over a WebSocket to the provisioner's `/attach` (the box and command in the first text frame, then stdin as binary
  frames and a text frame for its end; back come stdout as binary frames, stderr as text and a close whose reason is
  the exit code, 255 when the bridge itself failed).
- `provisioner/apps/server`: the provisioner as its own process (`bun run --cwd provisioner/apps/server provisioner`,
  port 7710). It serves the Boxes group (`BoxesHandlers` in `@tether/box`) on the Docker, Proxmox or AWS runtime chosen
  by `TETHER_PROVISIONER`, and `AttachSocket` on `/attach`, which runs the box's attach command on its own host and
  pipes it to the relay; `TETHER_WARD_HOST`, `TETHER_WARD_PORT` and `TETHER_WARD_GATE` say where boxes find the ward.
- `tether/packages/client` (`@tether/client`): tether's public client. `Runs.ts` holds the run calls the CLI makes
  (inspect, ask, label, change, review) as `Runs` and `RunTools`; `Console.ts` the console's live streams (`watchRuns`,
  `watchRun`) as `ConsoleRpcs`.
- Each client has its own `Endpoint.ts`, the only place a call becomes a transport: `Endpoint.call` gives a call's RPC
  and its MCP tool from one definition (name, description, payload, success, error), `Endpoint.stream` a streaming RPC
  (MCP tools cannot stream), and `Endpoint.group` and `Endpoint.toolkit` derive the RPC group and the toolkit. Each
  project keeps its own copy so neither needs the other for it.
- `tether/apps/server`: the orchestrator. `tools/server.ts` wires it; `src/JournalRepo.ts` is the Postgres-backed workflow
  engine (Effect cluster's SingleRunner); `src/Boxes.ts` opens boxes through the provisioner's contract only
  (`BoxesClient`: claim, then admit the returned token to the ward with the run's policy and credentials from
  `src/Credentials.ts`), keeping a warm pool of two that a run renames and re-admits under its own policy. With
  `TETHER_PROVISIONER_URL` it talks to a separate provisioner; without it `tools/server.ts` serves the same handlers in
  process. Lint keeps `@tether/sandbox` and `@tether/box` out of tether's `src/`; `src/Steps.ts` turns commands, agent calls and API calls into journaled
  activities that record their time (a command a workflow lets fail records its step as `accepted` when it exits
  non-zero, which the console shows as "failed, run carried on", never as done; every attempt of a step is its
  own row in `tether_attempts`: why it started (first, retry, or restart after its process died), its input, its
  output or its full failure from `Failure.ts` (tag, kind, detail, stack), and the boot that ran it, listed in the
  console's Steps tab and timeline drawer; a step given a `retry` policy tries again, with exponential backoff, only
  on an error flagged `retryable`, which `ForgeError` sets for dropped connections, 5xx and 429, so Label's forge
  reads retry and writes, which could repeat a comment or a pull request, never do); `src/workflows/` holds Inspect, Ask, Label, Reply, Triage, Thread, Change,
  Review, CodexReview and IssueTriage; `src/Watch.ts` polls Gitea for open pull requests and tells a Change or Review run about comments, merges
  and closes on its PR; `src/Nightly.ts` starts a Review of each repo in `TETHER_REVIEW_REPOS` on `TETHER_REVIEW_CRON`
  (skipping a repo whose last review is still going); `src/Hooks.ts` takes Gitea webhooks; `src/chat/` is the Slack
  (Socket Mode) and Discord (Gateway) front door; `src/Secrets.ts` reads `TETHER_SECRETS` from Secrets Manager.
- Agent steps survive running out of model tokens: `Agent.ask` fails with `OutOfTokens` (with the wait the model asked
  for) on a ChatGPT usage limit or a rate limit, and `think` in `Steps.ts` sleeps on a durable clock, then sends "carry
  on" into the same Pi conversation under a new request id, up to 40 times. The waits show as `out of tokens` and
  `waiting` events on the run.
- Claude Code is the second agent kind (`docs/claude-code.md`). A `think` step whose model is a Claude model
  (`claude-*`, `sonnet`, `opus`, `haiku`; `harnessOf` in `Steps.ts`) runs Claude Code in the box instead of Pi:
  `ClaudeCode` (`tether/packages/agent/src/claude/`) starts `claude -p` with stream-json over the box's attach, reads
  the events into the same `Answer`, opens a span per model turn and tool call, copies its session file out of the box
  after every run and mirrors it, and records each answer by request key so a retry never runs a turn twice. Every box
  image carries a pinned Claude Code (`claudeBox` in `ClaudeBox.ts`). The box never holds the model credential: for the
  step, `withModel` admits the box to the ward again with `modelPolicy` added (only `POST /v1/messages` and
  `count_tokens`, and reads, on `api.anthropic.com`) and the `anthropic` integration's token injected (a subscription
  token as a bearer token, an API key as `x-api-key`), then takes it away. Sealing a Claude Code step admits the box
  with the model only instead of taking it off the network.
- CodexReview: every new head of main in `TETHER_CODEX_REPOS` is reviewed against Shane's Engineering Codex
  (`TETHER_CODEX_SOURCE`, `owner/repo@ref`, default `sth/engineering-codex@draft`) on `TETHER_CODEX_MODEL`. The watcher
  starts one run per commit (`codex:owner/repo@sha`, reviewing from the last head it saw, or the commit's parent after a
  restart). The run marks a `codex` commit status pending, clones the repo and the Codex into a box, writes the diff as
  one patch per file without lock files, seals the box, and an agent returns findings that each cite a rule ID and
  MUST or SHOULD. A deterministic step sets the status (failure only on a MUST, its target the run in the console at
  `TETHER_PUBLIC_URL`) and, when anything was found, adds the findings (at most five SHOULD notes) as a comment on the
  repo's one open "Codex findings on main" issue from tether-bot, under the AI label, opening it if none is open. Each
  review sees only its commit's diff, so a clean review does not close the issue; whoever fixes the findings does. A
  clean commit gets a green check and nothing else. Outside text that reaches an agent (issue titles and bodies, change
  requests, review feedback) goes through `Fenced.fenced`, which wraps it in a labelled section after stripping every
  section label from it.
- Integrations (`src/integrations/`): Gitea, GitHub, Discord and Slack credentials live in Postgres
  (`tether_integrations`, `tether_credentials`), each integration with a list of credentials. A credential is a value
  sealed with AES-GCM under `TETHER_SECRET_KEY` (32 bytes, base64) or a reference read when it is used (`env:NAME`,
  `openbao:<mount>/<path>#field` with `TETHER_OPENBAO_ADDR` and `TETHER_OPENBAO_TOKEN`). The newest credential that has
  not expired is used, so adding one and giving the old one an expiry rotates without a restart; every use is recorded
  on the credential. On boot each token still set in the environment (`TETHER_GITEA_TOKEN`, `TETHER_GITHUB_APP`,
  `TETHER_DISCORD_TOKEN`, `TETHER_SLACK_BOT_TOKEN`) becomes an integration whose credential references it, once. The
  ward's credentials and the forge clients resolve through the store on every admission and request, and fall back to
  the old settings when no integration holds them. A GitHub App credential is the app's JSON (`id`, `slug`, `pem`):
  tether signs a JWT with WebCrypto, finds the installation and mints an installation token, cached for 50 minutes;
  `TETHER_GITHUB_API` (default `https://api.github.com`) points the GitHub forge, which local demos set to the fake
  world's `/github`.
- GitHub issues (`src/Issues.ts`, `workflows/Issue.ts`): every minute tether lists the open issues on each repo its
  GitHub App is installed on and starts one IssueTriage run per issue (`issue:github:owner/repo#n`). An issue opened by
  the repo's owner, or labelled `tether`, goes to an agent in a sealed box with a shallow clone; the title and body are
  passed as data in fixed tags. If it judges the fix trivial, tether comments under the AI label and starts a Change
  run on the github forge whose request ends `Fixes #n`, so the pull request comes from the app (`tether-seethruhead[bot]`)
  and closes the issue when merged; otherwise it comments why and leaves it. Anyone else's issue only gets the
  `needs-triage` label: no agent reads it. Review comments on those pull requests do not reach the Change run yet (the
  watcher polls Gitea only).
- Morning summary (`src/Morning.ts`): with `TETHER_SUMMARY_CHANNEL` (`discord:<channel id>` or `slack:<channel>`), tether
  posts one message on `TETHER_SUMMARY_CRON` (default `0 8 * * *`, in `TETHER_TIME_ZONE`, else `TZ`): the last 24 hours of runs,
  what failed with its first line, what is still going with its latest event, Codex findings with their issues, and a
  count of what finished, each linked to its run in the console. If it cannot be built, it says so in the channel. In the homelab it posts to `#tether` on Shane's
  Discord, where @mentions of tether-bot start a Reply run.
- The agent rooms (`src/Rooms.ts`, `src/Announce.ts`): with `TETHER_ROOMS_URL` (sth-fold) and `TETHER_ROOMS_TOKEN` (tether's
  own rooms-only app token, `rooms:tether:<token>` in sth-fold's `APP_TOKENS`), the same summary also goes to
  `TETHER_ROOMS_CHANNEL` (default `homelab`) with plain links, and every 30 seconds tether posts each run that failed
  since it started (looking back 15 minutes) there, mentioning `TETHER_ROOMS_MENTION` (default `chief-of-staff`): the
  workflow, repo, failing step, the error's first line and the run's link. A post is authored as the tether service.
  Each message carries a call id (`tether:failed:<run>`, `tether:summary:<date>`), so a retry is stored once; a posted
  failure gets an `announced` event on its run, and one the rooms refused is tried again on the next pass.
- Review (`tether run review`, nightly in the homelab): clone, install, typecheck and lint, fast tests, then an agent on
  `gpt-6-astra` reviews the architecture against the repo's AGENTS.md, writes `docs/reviews/architecture-<date>.md`,
  fixes what is small and safe, and opens a PR; from there it is Change's loop (comments start new rounds, a merge or
  close ends it). The shared loop is `pullLoop` in `workflows/Change.ts`.
- `deploy/homelab/Dockerfile` is the server image; `.gitea/workflows/server.yml` publishes it on a push to main and pins
  its digest in the homelab repo's `tether` stack on ubuntu-docker, which deploys it.
- `tether/apps/console`: the run console, a Foldkit app (`bun run --cwd tether/apps/console dev`, port 5180, proxying its RPC
  socket to the server on 7700). In dev it shows Foldkit's DevTools panel (the DEV badge) and runs the DevTools MCP
  relay on loopback; `.mcp.json` starts `@foldkit/devtools-mcp`, whose `foldkit_*` tools read the Model and Message
  history of a console open in a browser tab and dispatch Messages. The clock's `Ticked` is kept out of history.
  Production builds contain neither the panel nor the relay. The run page is built from the workflow design
  system: `lib/execution.ts` turns a run's steps, attempts and events into the kit's `Execution` (groups, attempts
  with outcomes, server boots, numbered events), and the page shows the kit's `RunHeader`, stuck-run banners
  (`lib/banners.ts`: a restart cut a step off, a step is on a later attempt, or it waits for tokens or a reply), the
  `Timeline` (a lane per step, a segment per attempt, a red band where no process held the run, a drawer with every
  attempt), an agent lane's conversation, and the numbered `History` (Events, By step, JSON). `update` is pure:
  opening a run returns `PushRunUrl`, copying a payload returns `CopyText`. Data comes over Effect RPC on a
  WebSocket (`ConsoleRpcs`): live data is a stream (`watchRuns`, `watchRun`) turned into Messages by a Foldkit
  subscription. Anything that is plain create, read, update or delete (a one-shot call such as a run action) uses
  `keyedQuery` from `foldkit/experimental/query` over the same RPC client, for its loading and error states, stale
  responses dropped and a cache per key; never hand-rolled loading flags in the Model.
  Its tests are `foldkit/story` stories (`src/app/update.test.ts`) and the pages' are `foldkit/scene` scenes
  (`src/pages/*.test.ts`) that find elements by role and name; both start from the named sample pages in
  `src/sample/pages.ts`, which the Storybook stories share. Vitest swaps StyleX for the kit's
  `@effect-workflow/ui/testing/stylex`.
- `tether/apps/design`: the console's design system as a Docusaurus site (`bun run --cwd tether/apps/design start`, port 3210). Its
  live examples are the console's Storybook stories, built by `bun run --cwd tether/apps/console design:examples`.
- `provisioner/apps/demo`: the ward demo. `src/boxes.ts` and `src/policies.ts` show composing specs and policies;
  `tools/demo.ts` wires the real ward and Docker.
- `tether/apps/cli`: `tether box ...` and `tether run ...`. `src/app/Cli.ts` is the command tree; `src/features/ssh` pins
  boat's host key under the alias `tether-<box id>` and hands the terminal to `ssh`; `src/features/runs` calls the
  server over RPC and exports its spans, so a trace starts at the command; `tools/tether.ts` is the entry point.
- `tooling/lint`: the oxlint house rules. `tooling/hooks`: the attribution check.

## How the program starts

`tools/tether.ts` builds the CLI with `makeTether(services)`. Services are provided per command, so `--help` and
argument errors never read config; a command that needs boat builds `BoatDevbox` then, and a missing key is reported
as one line. `provisioner/apps/demo` follows the same shape with `makeDemo(boxes)`. `tether/apps/server/tools/server.ts` reads config
once, builds every layer and launches the HTTP server, the workflows, the Gitea watcher and the chat listeners.

## Decisions

- Boxes are full VMs on boat and containers locally. Stop saves the disk and ends the machine; resume brings it back
  with a new IP, so host keys are pinned by alias, never by address. Disks are kept 14 days after a stop.
- Agents' tools reach a box through pi-env's daemon: over SSH with `RemoteExecutionEnv` on boat, over `docker exec -i`
  locally. With a separate provisioner the daemon's stdio goes through the provisioner's attach socket, so tether needs
  neither Docker access nor the boxes' SSH key. The Durable worker, its storage and credentials stay on the control
  plane.
- Create and fork send an `Idempotency-Key`, so a lost response never starts a second billed box.
- Boxes started by tether carry `owner=tether`; `tether box ls` shows only those unless `--all`.
- The ward is one process for every box, not a sidecar per box. A box is told who it is by the token in its
  `HTTPS_PROXY`; the token is a label on the container, so a box reattached after a restart, or renamed out of the
  pool, gets the same one.
- Boxes hold no credentials unless a box asks for one with `Box.secret`, and tether's own boxes do not. The ward adds
  credentials on the way out, and only those the box's egress injects (`Egress.inject`): each admission carries its
  own, so a pooled box or one whose egress injects none gets none. An injection names the header it sets,
  `Authorization` unless it says `x-api-key` (Anthropic's API keys). A box's own `Authorization`, `Cookie` and
  `x-api-key` headers go out only on reads (registries hand out anonymous tokens the box must send back), never on a
  write, also when the ward injects one, so code in a box cannot use a credential of its own to carry data out. Boxes and egresses name secrets
  (`SecretName`); the server's `Credentials` layer holds the values.
- A box cannot skip the ward or reach another box. Each box has its own internal Docker network
  (`tether-boxes-<token>`, named by its ward token so it survives the rename out of the pool) with no route out; the
  only other thing on it is the gate (`tether-gate`, socat), which forwards the ward's port and nothing else to the
  ward on the host. Boxes have no DNS for the outside world; they name hosts in their CONNECT and the ward resolves
  them. The ward takes a CONNECT only to port 443 of a host the policy names, or to a `host:port` it names exactly. A
  box found on any other network is not reattached, so it is recreated on its own.
- Box networks take a /28 from tether's own range (`Egress.subnets`, `10.213.0.0/16` by default, `BoxNetworks.ts`), never
  from the Docker daemon's default address pools, which every other stack on the host shares. A start that fails
  removes the network it made, and the provisioner removes any `tether-boxes-*` network no box holds (a sealed box
  still holds its own) once it is ten minutes old, at boot and after every remove.
- Package hosts (npm, bun.sh, ghcr.io) are decrypted like GitHub and Gitea, not tunnelled, so a run may only read from
  them: an upload to a registry, which would carry data out under someone else's account, is refused like any other
  write.
- A workflow can seal its box: `sealBox` takes it off every network (`docker network disconnect`) for the agent step and
  `unsealBox` puts it back for the deterministic steps after. Review does this: it installs and checks with the ward,
  then the agent works with no network at all. A sealed agent can still read docs through `read_web_page`, a Pi tool
  that runs on the host, fetches only https pages on the run's reading list (redirects are followed only while they stay
  on it), returns plain text cut to a limit, and refuses anything else with an instruction. The rules are in
  `tether/packages/agent/src/Web.ts`.
- Denials are instructions: each says why, what to do instead and what it is not ("not a permission problem"), because
  the agent reads the error at the moment it matters.
- tether never needs the raw Docker socket. In the homelab it talks to Docker through a socket proxy that allows only
  containers, exec, images, networks, build, start, ping and version, and runs as a non-root user. Images are built
  with Docker's classic builder (`DOCKER_BUILDKIT=0`, files written with `RUN` and base64, no heredocs), because
  BuildKit's `/grpc` stream does not pass through the proxy and buildx would fall back to a privileged builder
  container.
- Docker boxes are not root. Every box image ends with a `box` user (uid and gid 10100, which own nothing on the host) owning `/work`
  and `/home/box`; a box runs as 10100:10100 with no capabilities, `no-new-privileges`, a read-only root filesystem and at most 2048 processes, and only `/work` and
  `/home/box` (volumes that last as long as the box), `/tmp` and `/run/secrets` (tmpfs) are writable. Tools are baked
  into the image by its spec; nothing in a run can install system packages, and there is no sudo. The agent's daemon
  is copied to `/home/box/pi-env`. The gate runs as nobody with no capabilities and a read-only filesystem.
- Images are named by the hash of their spec. The same spec on replay finds its image; a tweak builds a new one.
- A run's idempotency key is its request id (`repo#pr@sha` for labelling, the Slack event or Discord message for
  replies), so a retried trigger joins the run already going instead of starting another.
- Steps that change the outside world (labels, comments, chat replies) are deterministic activities after the agent
  step; the agent decides through the `decide` tool and never holds the credential that applies the decision.

## Not done yet

More network levels (internal: only named services; watched: an agent approves unusual calls) and an outbox for actions the agent asks for. Box
tokens that live only while a box is awake. Pushes are limited to the run's own branch name but not to its repo. Disk limits on boxes,
and read-only paths in the Docker provisioner. Boat as a sandbox runtime. Proxmox and EC2 boxes do not pin SSH host keys yet. The AWS
runtime has only run against Floci, never a real account (IAM, real AMI bakes, spot interruptions). Messages on allowed calls
(through the agent's conversation, not the response). Tests for the server, agent and api packages (coverage is below
the 100% bar). Gitea webhooks (Gitea's allow list refuses LAN addresses, so the server polls).

## What the linter enforces

oxlint with the Effect presets and the house rules: no loops, `let`, mutation, comments, nested ifs, multi-line
logical chains, casts or `Effect.gen` wrappers; `Effect.run*` only in `src/app/server.ts` and `tools/`; app and
package boundaries, and the project direction above; SQL only in `*Repo.ts`; `Rpc.make`, `RpcGroup.make`, `Tool.make`, `Toolkit.make` and `HttpApi*` only in a
client's `src/Endpoint.ts`, so a call is declared once and a feature never builds a procedure or tool itself.

From `@sth/lint`: no `_tag` compared or written by hand (`sth/no-tag-compare`, `sth/no-tag-literal`; build values with
the union's constructors and branch with its `match`, guards or `Match`), and `unknown` only at the edge
(`sth/unknown-at-edge`). A file joins the rule's `edges` list in `tooling/lint/oxlintrc.json` only when untyped data
really enters there and it decodes on the spot; tests may still use tagged literals and `unknown`.

## What reviewers check instead

Scopes around every resource, brands on every id, single level of abstraction per function, service methods that fit
on a screen, tests that fail when the behaviour they guard breaks.
