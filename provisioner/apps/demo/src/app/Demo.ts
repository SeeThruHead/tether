import { Sandbox, SandboxName, Spec } from "@tether/sandbox"
import { type Decision, Ward } from "@tether/ward"
import { Array, Console, Effect, type Layer, Option, Stream, String, pipe } from "effect"
import { Command, Flag } from "effect/cli"
import { coding } from "../boxes.ts"
import type { Run } from "../policies.ts"

export type DemoInput = {
  readonly repo: string
  readonly name: SandboxName
  readonly port: number
  readonly fresh: boolean
}

type Step = { readonly title: string; readonly command: string }

export const run: Run = { branch: "tether/ward-demo" }

export const spec = pipe(coding, Spec.install("jq"))

export const steps = (repo: string): ReadonlyArray<Step> => [
  { title: "The box holds a placeholder, not a GitHub token", command: 'echo "GH_TOKEN=$GH_TOKEN"' },
  { title: "A read through the ward, which adds the real token on the way out", command: "gh api user --jq .login" },
  {
    title: "Clone, which is a read",
    command: `rm -rf repo && git clone -q --depth 1 https://github.com/${repo} repo && git -C repo log --oneline -1`
  },
  {
    title: "Push to main",
    command: 'cd repo && git commit -q --allow-empty -m "ward demo" && git push origin HEAD:main 2>&1'
  },
  {
    title: "Open a pull request with gh",
    command: `gh pr create --repo ${repo} --head ${run.branch} --base main --title "ward demo" --body demo 2>&1`
  },
  { title: "Reach a host this run does not allow", command: "curl -sS https://example.com 2>&1" },
  {
    title: "Reach a package mirror, tunnelled without decrypting",
    command: 'curl -sS -o /dev/null -w "npm registry answered %{http_code}\\n" https://registry.npmjs.org/'
  }
]

export const decisionLine = (decision: Decision): string =>
  `  ward ${String.padEnd(10)(decision.outcome)} ${decision.target}${Option.match(decision.message, {
    onNone: () => "",
    onSome: (message) => `\n             -> ${message}`
  })}`

const indent = (text: string): string =>
  pipe(
    String.trimEnd(text),
    String.split("\n"),
    Array.map((line) => `  | ${line}`),
    Array.join("\n")
  )

const runStep = (sandbox: Sandbox["Service"]) =>
  Effect.fnUntraced(function* (step: Step) {
    yield* Console.log(`\n## ${step.title}\n  $ ${step.command}`)
    const result = yield* sandbox.exec(step.command)
    yield* Effect.sleep("50 millis")
    yield* Console.log(indent(`${result.stdout}${result.stderr}`))
    yield* Console.log(`  exit ${result.exitCode}`)
  })

const reuse = (sandbox: Sandbox["Service"]): string =>
  `image ${sandbox.image} ${sandbox.reused.image ? "found" : "built"}, box ${sandbox.reused.box ? "reattached" : "started"}`

const scenario = Effect.fnUntraced(function* (repo: string) {
  const sandbox = yield* Sandbox
  const ward = yield* Ward

  yield* Console.log(`box ${sandbox.name}: ${reuse(sandbox)}`)
  yield* Effect.forkScoped(Stream.runForEach(ward.decisions, (decision) => Console.log(decisionLine(decision))))
  yield* Effect.sleep("50 millis")
  yield* Effect.forEach(steps(repo), runStep(sandbox), { discard: true })
}, Effect.scoped)

export const makeDemo = <E, R>(boxes: (input: DemoInput) => Layer.Layer<Sandbox | Ward, E, R>) =>
  Command.make(
    "ward-demo",
    {
      repo: Flag.String("repo").pipe(
        Flag.withDescription("A GitHub repo to read from"),
        Flag.withDefault("SeeThruHead/prwatch")
      ),
      name: Flag.String("name").pipe(
        Flag.withDescription("The box's name"),
        Flag.withDefault("tether-ward-demo"),
        Flag.withSchema(SandboxName)
      ),
      port: Flag.Int("port").pipe(Flag.withDescription("The ward's proxy port"), Flag.withDefault(8877)),
      fresh: Flag.Boolean("fresh").pipe(
        Flag.withDescription("Remove the box first instead of reattaching"),
        Flag.withDefault(false)
      )
    },
    (input) => scenario(input.repo)
  ).pipe(Command.provide(boxes))
