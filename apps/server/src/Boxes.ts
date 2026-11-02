import { Agent } from "@tether/agent"
import {
  Box,
  type Credentials,
  Egress,
  type EgressProxy,
  Environment,
  type Limit,
  type Limits,
  SecretName
} from "@tether/box"
import { Runtime, type Sandbox, SandboxError, SandboxName, Spec } from "@tether/sandbox"
import { Git, GitHub, Http, Policy } from "@tether/ward"
import { Array, Context, Effect, Layer, Option, RcMap, Ref, pipe } from "effect"
import type { Digest, SecureRandom } from "effect/crypto"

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
  Spec.setup("curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash"),
  Spec.setup("git config --system user.name tether && git config --system user.email tether-bot@sthloc.vip")
)

export const secrets = {
  githubApi: SecretName.make("github-api"),
  githubGit: SecretName.make("github-git"),
  gitea: SecretName.make("gitea")
}

export const runBox = Box.image(runSpec)

export const runEgress = Egress.proxy.pipe(
  Egress.allow<Run>([...GitHub.hosts, giteaHost], Http.any(Http.reads, GitHub.query, Git.fetches)),
  Egress.rules(pushRules),
  Egress.tunnel("registry.npmjs.org", "bun.sh", "ghcr.io", "pkg-containers.githubusercontent.com"),
  Egress.inject(["api.github.com"], secrets.githubApi),
  Egress.inject(["github.com"], secrets.githubGit),
  Egress.inject([giteaHost], secrets.gitea)
)

export const placements = (limit: Limit) => {
  const where = Environment.make.pipe(Environment.limits(limit))

  return {
    inPool: runBox.pipe(Environment.into(where)),
    inRun: runBox.pipe(Environment.into(where.pipe(Environment.egress(runEgress))))
  }
}

type Placed = Environment.Placed<EgressProxy | Credentials | Limits, Run>

export const daemonPath = "/home/box/pi-env"

export class Boxes extends Context.Service<
  Boxes,
  {
    open(name: string): Effect.Effect<Sandbox["Service"], SandboxError>
    close(name: string): Effect.Effect<void, SandboxError>
  }
>()("tether/server/Boxes") {
  static readonly layer = (options: { readonly pool: number; readonly limit: Limit }) =>
    Layer.effect(
      Boxes,
      Effect.gen(function* () {
        const runtime = yield* Runtime
        const agent = yield* Agent
        const services = yield* Effect.context<
          Runtime | EgressProxy | Digest.Digest | SecureRandom.SecureRandom | Credentials | Limits
        >()

        const scope = yield* Effect.scope
        const { inPool, inRun } = placements(options.limit)

        const prepare = Effect.fn("Boxes.prepare")(function* (name: string, placed: Placed) {
          const sandbox = yield* Environment.provision(placed, {
            name: SandboxName.make(name),
            context: { branch: `tether/${name}` },
            fresh: false
          }).pipe(Effect.provide(services))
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
          lookup: (name: string) => prepare(name, inPool),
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

          return yield* prepare(name, inRun)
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
