import { Agent } from "@tether/agent"
import { Box, type Credentials, type Limits, SecretName } from "@tether/box"
import { Runtime, type Sandbox, SandboxError, SandboxName, Spec } from "@tether/sandbox"
import { Git, GitHub, Http, Policy, type Ward } from "@tether/ward"
import { Array, Context, Effect, Layer, Option, RcMap, Ref, pipe } from "effect"
import type { Crypto } from "effect/Crypto"

export type Run = { readonly branch: string }

export const giteaHost = "gitea.sthloc.vip"

const ownBranch = (push: Git.Push, run: Run): boolean => Array.every(push.refs, (ref) => ref === Git.branch(run.branch))

export const runPolicy = Policy.combine(
  Policy.make<Run>({
    intercept: [...GitHub.hosts, giteaHost],
    rules: [Policy.allow(Http.any(Http.reads, GitHub.query, Git.fetches))]
  }),
  Policy.make<Run>({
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
  }),
  Policy.make<Run>({
    tunnel: ["deb.debian.org", "registry.npmjs.org", "bun.sh", "ghcr.io", "pkg-containers.githubusercontent.com"]
  })
)

export const runSpec = pipe(
  Spec.from("debian:13-slim"),
  Spec.install("bash", "curl", "git", "unzip", "ripgrep", "jq"),
  Spec.setup("curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash"),
  Spec.setup("git config --system user.name tether && git config --system user.email tether-bot@sthloc.vip")
)

export const secrets = {
  githubApi: SecretName.make("github-api"),
  githubGit: SecretName.make("github-git"),
  gitea: SecretName.make("gitea")
}

export const pooledBox = Box.image(runSpec).pipe(Box.limits({ cpus: 4, memoryGiB: 8 }))

export const runBox = pooledBox.pipe(
  Box.policy(runPolicy),
  Box.credential(["api.github.com"], secrets.githubApi),
  Box.credential(["github.com"], secrets.githubGit),
  Box.credential([giteaHost], secrets.gitea)
)

type RunBox = Box.Box<Credentials | Limits, Run>

export const daemonPath = "/usr/local/bin/pi-env"

export class Boxes extends Context.Service<
  Boxes,
  {
    open(name: string): Effect.Effect<Sandbox["Service"], SandboxError>
    close(name: string): Effect.Effect<void, SandboxError>
  }
>()("tether/server/Boxes") {
  static readonly layer = (options: { readonly pool: number }) =>
    Layer.effect(
      Boxes,
      Effect.gen(function* () {
        const runtime = yield* Runtime
        const agent = yield* Agent
        const services = yield* Effect.context<Runtime | Ward | Crypto | Credentials | Limits>()

        const scope = yield* Effect.scope

        const prepare = Effect.fn("Boxes.prepare")(function* (name: string, box: RunBox) {
          const sandbox = yield* Box.provision(box, {
            name: SandboxName.make(name),
            context: { branch: `tether/${name}` },
            fresh: false
          }).pipe(
            Effect.provide(services),
            Effect.mapError((error) =>
              error._tag === "SandboxError"
                ? error
                : new SandboxError({ action: `open ${name}`, detail: error.message })
            )
          )
          yield* Effect.annotateCurrentSpan({
            "box.name": name,
            "box.image": sandbox.image,
            "box.reused": sandbox.reused.box,
            "box.image_reused": sandbox.reused.image
          })
          yield* sandbox.reused.box ? Effect.void : sandbox.upload(agent.daemon, daemonPath)

          return sandbox
        })

        const warm = yield* RcMap.make({
          lookup: (name: string) => prepare(name, pooledBox),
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

        const claim = Ref.modify(ready, (slots): [Option.Option<string>, ReadonlyArray<string>] => [
          Array.head(slots),
          Array.drop(slots, 1)
        ])

        const adopt = Effect.fnUntraced(function* (pooled: string, name: string) {
          yield* RcMap.invalidate(warm, pooled)
          yield* runtime.rename(SandboxName.make(pooled), SandboxName.make(name))
          yield* refill(pooled)
        })

        const take = Effect.fn("Boxes.take")(function* (name: string) {
          const existing = yield* runtime.find(SandboxName.make(name))
          yield* Effect.annotateCurrentSpan({ "box.reattached": Option.isSome(existing) })
          const slot = Option.isSome(existing) ? Option.none<string>() : yield* claim
          yield* Option.match(slot, {
            onNone: () => Effect.void,
            onSome: (pooled) => adopt(pooled, name)
          })
          yield* Effect.annotateCurrentSpan({ "box.pooled": Option.isSome(slot) })

          return yield* prepare(name, runBox)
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
            const sandbox = yield* Effect.scoped(RcMap.get(open, name))
            yield* sandbox.remove
            yield* RcMap.invalidate(open, name)
          })
        })
      })
    )
}
