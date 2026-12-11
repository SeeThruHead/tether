import { Agent, type ClaudeAuth } from "@tether/agent"
import { BoxName, BoxesClient, type ExecResult, ProvisionerError, type Size, Spec } from "@tether/provisioner-client"
import { type Credential, Git, GitHub, Http, Policy, Token, Ward } from "@tether/ward"
import { Array, Context, Effect, FileSystem, Layer, Option, RcMap, Ref, Schema, ScopedRef, pipe } from "effect"
import { anthropicCredential, anthropicTokenOf, authOf, claudeBox, modelPolicy } from "./ClaudeBox.ts"
import { Credentials, SecretName } from "./Credentials.ts"

export type Run = { readonly branch: string }

export const giteaHost = "gitea.sthloc.vip"

const ownBranch = (push: Git.Push, run: Run): boolean => Array.every(push.refs, (ref) => ref === Git.branch(run.branch))

const pushRules = Policy.make<Run>({
  rules: [
    Policy.allow(Git.pushes(ownBranch)),
    Policy.deny(
      Git.pushes((push, run) => !ownBranch(push, run)),
      (_, run) => ({
        because: `this run pushes only to its own branch, ${run.branch}.`,
        instead: `push with \`git push origin HEAD:${run.branch}\`; tether opens the pull request from there.`,
        notA: "permission problem; do not ask the user for access"
      })
    )
  ]
})

export const runSpec = pipe(
  Spec.from("debian:13-slim"),
  Spec.install("bash", "curl", "git", "unzip", "ripgrep", "jq"),
  Spec.env("PROTO_OFFLINE", "0"),
  Spec.setup("curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash"),
  Spec.setup("git config --system user.name tether && git config --system user.email tether-bot@sthloc.vip"),
  claudeBox
)

export const secrets = {
  githubApi: SecretName.make("github-api"),
  githubGit: SecretName.make("github-git"),
  gitea: SecretName.make("gitea"),
  anthropic: SecretName.make("anthropic")
}

export const packageHosts = ["registry.npmjs.org", "bun.sh", "ghcr.io", "pkg-containers.githubusercontent.com"]

export const runPolicy = Policy.combine<Run>(
  Policy.make<Run>({
    intercept: [...GitHub.hosts, giteaHost, ...packageHosts],
    rules: [Policy.allow(Http.any(Http.reads, GitHub.query, Git.fetches))]
  }),
  pushRules
)

export const injections: ReadonlyArray<{ readonly hosts: ReadonlyArray<string>; readonly secret: SecretName }> = [
  { hosts: ["api.github.com"], secret: secrets.githubApi },
  { hosts: ["github.com"], secret: secrets.githubGit },
  { hosts: [giteaHost], secret: secrets.gitea }
]

export const daemonPath = "/home/box/pi-env"

export type Level = "run" | "with model" | "model only"

export const policyFor = (level: Level) => {
  if (level === "run") return runPolicy

  if (level === "with model") return Policy.combine<Run>(runPolicy, modelPolicy)

  return modelPolicy
}

export type Box = {
  readonly name: BoxName
  readonly image: string
  readonly reused: { readonly image: boolean; readonly box: boolean }
  exec(command: string): Effect.Effect<ExecResult, ProvisionerError>
  attach(command: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<string>, ProvisionerError>
  upload(path: string, content: Uint8Array): Effect.Effect<void, ProvisionerError>
  download(path: string): Effect.Effect<Uint8Array | null, ProvisionerError>
  admitAs(level: Level): Effect.Effect<void, ProvisionerError>
  readonly level: Effect.Effect<Level>
  readonly claudeAuth: Effect.Effect<ClaudeAuth, ProvisionerError>
  readonly seal: Effect.Effect<void, ProvisionerError>
  readonly unseal: Effect.Effect<void, ProvisionerError>
  readonly remove: Effect.Effect<void, ProvisionerError>
}

const failed = (action: string) => (error: { readonly message: string }) =>
  new ProvisionerError({ action, detail: error.message })

export class Boxes extends Context.Service<
  Boxes,
  {
    open(name: string): Effect.Effect<Box, ProvisionerError>
    close(name: string): Effect.Effect<void, ProvisionerError>
  }
>()("tether/server/Boxes") {
  static readonly layer = (options: {
    readonly pool: number
    readonly limit: Size
    readonly proxy: { readonly host: string; readonly port: number }
  }) =>
    Layer.effect(
      Boxes,
      Effect.gen(function* () {
        const boxes = yield* BoxesClient
        const ward = yield* Ward
        const agent = yield* Agent
        const store = yield* Credentials
        const fs = yield* FileSystem.FileSystem
        const scope = yield* Effect.scope
        const proxy = { ...options.proxy, authority: ward.authority }

        const runCredentials = Effect.forEach(injections, (injection) =>
          Effect.map(store.resolve(injection.secret), (authorization): Credential => ({
            hosts: injection.hosts,
            authorization
          }))
        )

        const anthropicToken = Effect.map(store.resolve(secrets.anthropic), anthropicTokenOf)

        const anthropic = Effect.map(anthropicToken, anthropicCredential)

        const credentialsFor = (level: Level) => {
          if (level === "run") return runCredentials

          if (level === "with model")
            return Effect.map(Effect.all([runCredentials, anthropic]), ([run, model]) => [...run, model])

          return Effect.map(anthropic, (model) => [model])
        }

        const handle = (
          claimed: {
            readonly name: BoxName
            readonly image: string
            readonly reused: { readonly image: boolean; readonly box: boolean }
          },
          levels: {
            readonly admitAs: (level: Level) => Effect.Effect<void, ProvisionerError>
            readonly level: Effect.Effect<Level>
          }
        ): Box => ({
          ...claimed,
          ...levels,
          exec: (command) => boxes.exec(claimed.name, command),
          attach: (command) => boxes.attach(claimed.name, command),
          upload: (path, content) => boxes.upload(claimed.name, path, content, false),
          download: (path) => boxes.download(claimed.name, path),
          claudeAuth: Effect.map(anthropicToken, authOf),
          seal: boxes.seal(claimed.name),
          unseal: boxes.unseal(claimed.name),
          remove: boxes.release(claimed.name)
        })

        const prepare = Effect.fn("Boxes.prepare")(function* (name: string, run: boolean) {
          const claimed = yield* boxes.claim({
            name: BoxName.make(name),
            spec: runSpec,
            proxy,
            size: options.limit,
            secrets: [],
            readOnly: [],
            fresh: false
          })

          const token = yield* Effect.orDie(Schema.decodeEffect(Token)(claimed.token))

          const admit = (level: Level) =>
            Effect.flatMap(run ? credentialsFor(level) : Effect.succeed([]), (credentials) =>
              ward
                .admit({
                  box: name,
                  token,
                  policy: run ? policyFor(level) : Policy.make<Run>({}),
                  context: { branch: `tether/${name}` },
                  credentials
                })
                .pipe(Effect.mapError(failed(`admit ${name} to the ward`)))
            )

          const admission = yield* ScopedRef.fromAcquire(admit("run"))
          const current = yield* Ref.make<Level>("run")

          const levels = {
            admitAs: (level: Level) => Effect.andThen(ScopedRef.set(admission, admit(level)), Ref.set(current, level)),
            level: Ref.get(current)
          }

          yield* Effect.annotateCurrentSpan({
            "box.name": name,
            "box.image": claimed.image,
            "box.reused": claimed.reused.box,
            "box.image_reused": claimed.reused.image
          })

          if (!claimed.reused.box) {
            const daemon = yield* fs.readFile(agent.daemon).pipe(Effect.mapError(failed("read the agent's daemon")))
            yield* boxes.upload(claimed.name, daemonPath, daemon, true)
          }

          return handle(claimed, levels)
        })

        const warm = yield* RcMap.make({
          lookup: (name: string) => prepare(name, false),
          idleTimeToLive: "1 day"
        })

        const ready = yield* Ref.make<ReadonlyArray<string>>([])

        const fill = Effect.fn("Boxes.fill")(function* (slot: string) {
          yield* Effect.scoped(RcMap.get(warm, slot))
          yield* Ref.update(ready, (slots) => [...slots, slot])
        })

        const refill = (slot: string) =>
          fill(slot).pipe(
            Effect.catch((error) => Effect.logWarning(`could not warm ${slot}: ${error.message}`)),
            Effect.forkIn(scope)
          )

        const claimSlot = Ref.modify(ready, (slots): [Option.Option<string>, ReadonlyArray<string>] => [
          Array.head(slots),
          Array.drop(slots, 1)
        ])

        const adopt = Effect.fnUntraced(function* (pooled: string, name: string) {
          yield* RcMap.invalidate(warm, pooled)
          yield* boxes.rename(BoxName.make(pooled), BoxName.make(name))
          yield* refill(pooled)
        })

        const take = Effect.fn("Boxes.take")(function* (name: string) {
          const existing = yield* boxes.find(BoxName.make(name))
          yield* Effect.annotateCurrentSpan({ "box.reattached": existing !== null })
          const slot = existing === null ? yield* claimSlot : Option.none<string>()
          yield* Option.match(slot, { onNone: () => Effect.void, onSome: (pooled) => adopt(pooled, name) })
          yield* Effect.annotateCurrentSpan({ "box.pooled": Option.isSome(slot) })

          return yield* prepare(name, true)
        })

        const open = yield* RcMap.make({ lookup: take, idleTimeToLive: "30 minutes" })

        yield* Effect.forEach(
          Array.makeBy(options.pool, (index) => `tether-pool-${index}`),
          refill,
          { discard: true }
        )

        return Boxes.of({
          open: (name) => Effect.scoped(RcMap.get(open, name)),
          close: Effect.fn("Boxes.close")(function* (name: string) {
            const box = yield* Effect.scoped(RcMap.get(open, name))
            yield* box.remove
            yield* RcMap.invalidate(open, name)
          })
        })
      })
    )
}
