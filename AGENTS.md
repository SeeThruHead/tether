# tether

Durable agents and the devboxes they work in. Today it holds the devbox layer and a CLI over it, sandboxes described
as composable specs, and the ward: the proxy every sandbox's traffic passes through, which enforces a blueprint's
policy and tells the agent what to do instead. The agent runtime (Pi Durable beside an Effect workflow engine) is next.

## Commands

Every command is a package.json script; moon tasks wrap them with inputs for caching. Never invoke a tool binary
directly.

- `bun run check`: format check, lint, typecheck and tests for every project (`moon run :check`).
- `bun run setup`: patch TypeScript and oxlint with the Effect language service, install the git hooks.
- `bun run --cwd apps/cli tether box --help`: the CLI. Commands that reach boat need `BOAT_API_KEY`.
- `GITHUB_TOKEN=$(gh auth token) bun run --cwd apps/demo ward-demo [--fresh]`: starts a Docker sandbox behind the
  ward and runs reads, a push to main, `gh pr create` and an unlisted host through it, printing each decision. Needs
  Docker; writes the ward's certificate authority to `~/.local/state/tether/ward`.

Hooks: pre-commit runs typecheck, lint and format check on affected projects; commit-msg rejects AI attribution;
pre-push runs the affected tests.

## Layout

- `packages/devbox`: `Devbox`, a provider-neutral service (create, get, list, stop, resume, fork, exec,
  authorizeSsh), and `BoatDevbox`, its boat.dev implementation over `BoatApi`, an HTTP client checked against boat's
  OpenAPI spec (`https://docs.boat.dev/openapi/boat-v1.yaml`). `@tether/devbox/testing` is an in-memory boat used by
  every test that needs one.
- `packages/ward`: the policy and the proxy.
  - `Policy.ts`: a policy is data: hosts to decrypt, hosts to tunnel, and rules. `decide` is pure; deny wins over
    allow, and a call no rule mentions is denied with a message naming it. Rules take the run's context, so a message
    can say "push to tether/x".
  - `GitHub.ts`, `Git.ts`, `Http.ts`: matchers over decoded calls (GraphQL query or mutation by field, git pushes by
    ref, reads by method). `Git.refusal` answers a push in git's report format, so git prints the message as
    `remote:`.
  - `Ward.ts`: the service. One CONNECT listener for every box; `admit` gives a box its own TLS endpoint, signed by the
    ward's authority, and returns the proxy URL with the box's token. Allowed calls are forwarded with the real
    credential; `decisions` streams every outcome.
  - `Connect.ts` reads the CONNECT head; `Exchange.ts` shapes forwarded headers and denials; `Certificates.ts` runs
    openssl.
- `packages/sandbox`: `Spec` (a box described as data: base image, packages, env, files, setup; tweak with `pipe`),
  `Sandbox.layer` (finds or builds the image named by the spec's hash, admits the box to the ward, finds or starts the
  box by name), and `Runtime` with its Docker implementation.
- `apps/demo`: the ward demo. `src/boxes.ts` and `src/policies.ts` show composing specs and policies;
  `tools/demo.ts` wires the real ward and Docker.
- `apps/cli`: `tether box ...`. `src/app/Cli.ts` is the command tree; `src/features/ssh` pins boat's host key under
  the alias `tether-<box id>` and hands the terminal to `ssh`; `tools/tether.ts` is the entry point.
- `packages/lint`: the oxlint house rules. `packages/hooks`: the attribution check.

## How the program starts

`tools/tether.ts` builds the CLI with `makeTether(services)`. Services are provided per command, so `--help` and
argument errors never read config; a command that needs boat builds `BoatDevbox` then, and a missing key is reported
as one line. `apps/demo` follows the same shape with `makeDemo(boxes)`.

## Decisions

- Boxes are full VMs. Stop saves the disk and ends the machine; resume brings it back with a new IP, so host keys are
  pinned by alias, never by address. Disks are kept 14 days after a stop.
- Agents' tools reach a box over SSH through Pi's `RemoteExecutionEnv` (`@earendil-works/pi-env`), the way Pi Durable
  is built to run tools on another machine. The Durable worker, its storage and credentials stay on the control
  plane; `Devbox.authorizeSsh` gives the target (host, port, user, host key). Boat's HTTP exec is for lifecycle and
  setup commands, capped at 600 seconds.
- Create and fork send an `Idempotency-Key`, so a lost response never starts a second billed box.
- Boxes started by tether carry `owner=tether`; `tether box ls` shows only those unless `--all`.
- The ward is one process for every box, not a sidecar per box. A box is told who it is by the token in its
  `HTTPS_PROXY`; the token is a label on the container, so a box reattached after a restart gets the same one.
- Boxes hold no credentials. The ward adds them on the way out, so a box that skips the proxy can still read public
  things but cannot write anywhere.
- Denials are instructions: each says why, what to do instead and what it is not ("not a permission problem"), because
  the agent reads the error at the moment it matters.
- Images are named by the hash of their spec. The same spec on replay finds its image; a tweak builds a new one.

## Not done yet

The box can still reach the internet directly if it ignores `HTTPS_PROXY` (it has no tokens to use there); closing
that needs a network the box can only leave through the ward. Boat as a sandbox runtime. Messages on allowed calls
(through the agent's conversation, not the response).

## What the linter enforces

oxlint with the Effect presets and the house rules: no loops, `let`, mutation, comments, nested ifs, multi-line
logical chains, casts or `Effect.gen` wrappers; `Effect.run*` only in `src/app/server.ts` and `tools/`; app and
package boundaries.

## What reviewers check instead

Scopes around every resource, brands on every id, single level of abstraction per function, service methods that fit
on a screen, tests that fail when the behaviour they guard breaks.
