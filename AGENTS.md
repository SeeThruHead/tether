# tether

Durable agents and the devboxes they work in. Today it holds the devbox layer and a CLI over it; the agent runtime
(Pi Durable beside an Effect workflow engine) is next.

## Commands

Every command is a package.json script; moon tasks wrap them with inputs for caching. Never invoke a tool binary
directly.

- `bun run check`: format check, lint, typecheck and tests for every project (`moon run :check`).
- `bun run setup`: patch TypeScript and oxlint with the Effect language service, install the git hooks.
- `bun run --cwd apps/cli tether box --help`: the CLI. Commands that reach boat need `BOAT_API_KEY`.

Hooks: pre-commit runs typecheck, lint and format check on affected projects; commit-msg rejects AI attribution;
pre-push runs the affected tests.

## Layout

- `packages/devbox`: `Devbox`, a provider-neutral service (create, get, list, stop, resume, fork, exec,
  authorizeSsh), and `BoatDevbox`, its boat.dev implementation over `BoatApi`, an HTTP client checked against boat's
  OpenAPI spec (`https://docs.boat.dev/openapi/boat-v1.yaml`). `@tether/devbox/testing` is an in-memory boat used by
  every test that needs one.
- `apps/cli`: `tether box ...`. `src/app/Cli.ts` is the command tree; `src/features/ssh` pins boat's host key under
  the alias `tether-<box id>` and hands the terminal to `ssh`; `tools/tether.ts` is the entry point.
- `packages/lint`: the oxlint house rules. `packages/hooks`: the attribution check.

## How the program starts

`tools/tether.ts` builds the CLI with `makeTether(services)`. Services are provided per command, so `--help` and
argument errors never read config; a command that needs boat builds `BoatDevbox` then, and a missing key is reported
as one line.

## Decisions

- Boxes are full VMs. Stop saves the disk and ends the machine; resume brings it back with a new IP, so host keys are
  pinned by alias, never by address. Disks are kept 14 days after a stop.
- Agents' tools reach a box over SSH through Pi's `RemoteExecutionEnv` (`@earendil-works/pi-env`), the way Pi Durable
  is built to run tools on another machine. The Durable worker, its storage and credentials stay on the control
  plane; `Devbox.authorizeSsh` gives the target (host, port, user, host key). Boat's HTTP exec is for lifecycle and
  setup commands, capped at 600 seconds.
- Create and fork send an `Idempotency-Key`, so a lost response never starts a second billed box.
- Boxes started by tether carry `owner=tether`; `tether box ls` shows only those unless `--all`.

## What the linter enforces

oxlint with the Effect presets and the house rules: no loops, `let`, mutation, comments, nested ifs, multi-line
logical chains, casts or `Effect.gen` wrappers; `Effect.run*` only in `src/app/server.ts` and `tools/`; app and
package boundaries.

## What reviewers check instead

Scopes around every resource, brands on every id, single level of abstraction per function, service methods that fit
on a screen, tests that fail when the behaviour they guard breaks.
