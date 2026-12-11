import { Agent, AgentError, type Answer, type ClaudeAuth, OutOfTokens } from "@tether/agent"
import { BoxName } from "@tether/provisioner-client"
import { initialState, routes as worldRoutes, State, World } from "@tether/world/Api.ts"
import {
  Array,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Random,
  Redacted,
  Ref,
  Schema,
  String
} from "effect"
import { BunHttpPlatform, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { HttpBody, HttpClient, HttpClientResponse, HttpRouter } from "effect/http"
import { WorkflowEngine } from "effect/workflow"
import { Boxes, type Level } from "./Boxes.ts"
import { Chat } from "./chat/Chat.ts"
import { ConsoleRoutes } from "./Console.ts"
import { Forges } from "./Forge.ts"
import { type HookOptions, Routes } from "./Hooks.ts"
import { Jira } from "./Jira.ts"
import { database } from "./JournalRepo.ts"
import { RunsRepo } from "./RunsRepo.ts"
import { AskLayer } from "./workflows/Ask.ts"
import { ChangeLayer } from "./workflows/Change.ts"
import { ReviewLayer } from "./workflows/Review.ts"
import { CodexReviewLayer } from "./workflows/CodexReview.ts"
import { IssueTriageLayer } from "./workflows/Issue.ts"
import { InspectLayer } from "./workflows/Inspect.ts"
import { LabelLayer } from "./workflows/Label.ts"
import { ReplyLayer } from "./workflows/Reply.ts"
import { ThreadLayer } from "./workflows/Thread.ts"
import { TriageLayer } from "./workflows/Triage.ts"

type Prompt = { readonly key: string; readonly prompt: string; readonly tools: string; readonly conversation: string }

export class Recorded extends Context.Service<
  Recorded,
  {
    readonly commands: Ref.Ref<ReadonlyArray<string>>
    readonly prompts: Ref.Ref<ReadonlyArray<Prompt>>
    readonly boxes: Ref.Ref<ReadonlyArray<string>>
  }
>()("test/Recorded") {
  static readonly layer = Layer.effect(
    Recorded,
    Effect.all({
      commands: Ref.make<ReadonlyArray<string>>([]),
      prompts: Ref.make<ReadonlyArray<Prompt>>([]),
      boxes: Ref.make<ReadonlyArray<string>>([])
    })
  )
}

const has = (command: string, part: string) => String.includes(part)(command)

const output = (command: string): { readonly exitCode: number; readonly stdout: string } => {
  if (has(command, "git diff --cached"))
    return { exitCode: 0, stdout: " src/proration.ts | 2 +-\ndiff --git a/x b/x\n" }

  if (has(command, "bun test")) return { exitCode: has(command, "broken") ? 1 : 0, stdout: "13 pass\n0 fail" }

  if (has(command, "wc -l")) return { exitCode: 0, stdout: "  7\n  210\n" }

  if (has(command, "log -1")) return { exitCode: 0, stdout: "abc1234 Prorate using real days" }

  if (has(command, "fails-here")) return { exitCode: 2, stdout: "" }

  return { exitCode: 0, stdout: "ok" }
}

export const fakeBoxes = Layer.effect(
  Boxes,
  Effect.gen(function* () {
    const recorded = yield* Recorded

    const asked = (name: string, part: string) =>
      Effect.map(Ref.get(recorded.prompts), (all) =>
        all.some((prompt) => String.startsWith(String.substring(7)(name))(prompt.key) && has(prompt.prompt, part))
      )

    const sandbox = (name: string, reused: boolean) => ({
      name: BoxName.make(name),
      image: "tether-sandbox:test",
      reused: { image: true, box: reused },
      exec: Effect.fnUntraced(function* (command: string) {
        yield* Ref.update(recorded.commands, (all) => [...all, command])
        const quiet = has(command, "git diff --cached") && (yield* asked(name, "no diff"))
        const failing = has(command, "bun test") && (yield* asked(name, "still failing"))

        if (failing) return { exitCode: 1, stdout: "1 fail", stderr: "" }

        return {
          ...(quiet ? { exitCode: 0, stdout: "" } : output(command)),
          stderr: has(command, "fails-here") ? "nope" : ""
        }
      }),
      attach: (command: ReadonlyArray<string>) => Effect.succeed(["docker", "exec", "-i", name, ...command]),
      upload: (path: string) => Ref.update(recorded.boxes, (all) => [...all, `upload ${name}:${path}`]),
      download: () => Effect.succeed(null),
      admitAs: (level: Level) => Ref.update(recorded.boxes, (all) => [...all, `admit ${name} ${level}`]),
      level: Effect.succeed<Level>("run"),
      claudeAuth: Effect.succeed<ClaudeAuth>("subscription"),
      remove: Effect.void,
      seal: Ref.update(recorded.boxes, (all) => [...all, `seal ${name}`]),
      unseal: Ref.update(recorded.boxes, (all) => [...all, `unseal ${name}`])
    })

    return Boxes.of({
      open: (name) =>
        Ref.modify(recorded.boxes, (all) => [sandbox(name, all.includes(`open ${name}`)), [...all, `open ${name}`]]),
      close: (name) => Ref.update(recorded.boxes, (all) => [...all, `close ${name}`])
    })
  })
)

const note = (index: number) => ({
  rule: "STRUCT-5",
  level: "SHOULD",
  file: "src/cart.ts",
  line: index + 1,
  problem: `step ${index} builds a string inline`,
  fix: "name the step"
})

const codexDecision = (prompt: string) =>
  has(prompt, "tidy")
    ? { summary: "A small, clean change.", findings: [] }
    : {
        summary: "Swallows a forge failure.",
        findings: [
          {
            rule: "FAIL-1",
            level: "MUST",
            file: "src/cart.ts",
            line: 12,
            problem: "the close failure is ignored",
            fix: "log the cause, then decide"
          },
          ...Array.makeBy(7, note)
        ]
      }

const decisionFor = (properties: Readonly<Record<string, unknown>>, prompt: string): unknown => {
  if (has(prompt, "undecided")) return null

  if ("trivial" in properties)
    return has(prompt, "typo")
      ? { trivial: true, reason: "A one-word typo in the README." }
      : { trivial: false, reason: "Needs a design decision about pricing." }

  if ("reason" in properties) return { labels: ["bug", "risky", "made-up"], reason: "money maths changed" }

  if ("priority" in properties)
    return {
      kind: "bug",
      priority: "High",
      labels: ["pricing"],
      reproduced: !has(prompt, "unreproduced"),
      fixed: !has(prompt, "unfixable"),
      comment: "Reproduced with a failing test."
    }

  if ("title" in properties) return { title: "Prorate using real days", summary: "Uses the billing period's length." }

  if ("findings" in properties) return codexDecision(prompt)

  return null
}

const toolOf = (tools: string) => (tools === "knowledge" ? "search_help_center" : "bash")

const answerFor = (prompt: string, decision: unknown, tools: string): Answer => ({
  text: `answer to: ${String.split("\n")(prompt)[0]}`,
  transcript: [
    { role: "user", text: prompt, tool: "", failed: false, at: 0, ms: 0 },
    { role: "tool call", text: '{"command":"bun test"}', tool: toolOf(tools), failed: false, at: 10, ms: 50 },
    { role: "assistant", text: "done", tool: "", failed: false, at: 60, ms: 30 }
  ],
  decision,
  tools: [{ name: toolOf(tools), arguments: "{}", failed: false }],
  turns: 2,
  tokens: { input: 1000, output: 100, cached: 0 },
  cost: 0.002
})

const baseTools = (input: { readonly box?: unknown; readonly knowledge?: unknown }): string => {
  if (input.box === undefined) return "knowledge"

  return input.knowledge === undefined ? "box" : "box+knowledge"
}

const toolsOf = (input: { readonly box?: unknown; readonly knowledge?: unknown; readonly reading?: unknown }) =>
  `${baseTools(input)}${input.reading === undefined ? "" : "+read_web_page"}`

const propertiesOf = (schema: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
  const properties = schema["properties"]

  return Predicate.isObject(properties) ? { ...properties } : {}
}

export const fakeAgent = Layer.effect(
  Agent,
  Effect.gen(function* () {
    const recorded = yield* Recorded

    return Agent.of({
      daemon: "/daemon",
      ask: Effect.fnUntraced(function* (input) {
        if (has(input.prompt, "agent breaks")) return yield* new AgentError({ detail: "model_not_found" })
        const tools = toolsOf(input)
        yield* Ref.update(recorded.prompts, (all) => [
          ...all,
          { key: input.key, prompt: input.prompt, tools, conversation: input.conversation ?? "" }
        ])

        if (input.model === "starved") return yield* new OutOfTokens({ detail: "usage limit", retryInMs: 20 })

        if (input.model === "rationed" && !has(input.key, "after-wait-2"))
          return yield* new OutOfTokens({ detail: "You have hit your ChatGPT usage limit (plus plan).", retryInMs: 50 })

        const decision =
          input.decision === undefined ? null : decisionFor(propertiesOf(input.decision.schema), input.prompt)

        return answerFor(input.prompt, decision, tools)
      })
    })
  })
)

export const testDatabase = database(Redacted.make("postgres://tether:tether@localhost:5433/tether_test"))

export const options: HookOptions = {
  secret: Redacted.make("s3cret"),
  model: "gpt-6-sol",
  chatModel: "gpt-6-luna",
  productRepo: "https://gitea.sthloc.vip/acme/shop",
  helpCenter: "http://world.test/helpcenter",
  checkInSeconds: 1,
  reviewReminderSeconds: 1,
  checkIns: 1,
  channels: { C0ENG: "engineer", C0SUP: "support", C0PROD: "product", "4242": "engineer" }
}

const fake = Redacted.make("fake")

type Target = (request: Request) => Promise<Response>

const forward = (target: Effect.Effect<Option.Option<Target>>, host: string) =>
  HttpClient.make(
    Effect.fnUntraced(function* (request) {
      const found = yield* target

      if (Option.isNone(found)) return yield* Effect.die(`nothing is listening on ${host}`)
      const body = request.body instanceof HttpBody.Uint8Array ? request.body.body : undefined

      const response = yield* Effect.promise(() =>
        found.value(
          new Request(String.replace(/^https?:\/\/[^/]+/, host)(request.url), {
            method: request.method,
            headers: request.headers,
            ...(body === undefined ? {} : { body })
          })
        )
      )

      return HttpClientResponse.fromWeb(request, response)
    })
  )

export const outsideWith = (client: Layer.Layer<HttpClient.HttpClient>) =>
  Layer.mergeAll(
    Forges.layer({
      gitea: { api: "http://world.test/github", cloneBase: "https://gitea.sthloc.vip", token: Effect.succeed(fake) },
      github: { api: "http://world.test/github", cloneBase: "https://github.com", token: Effect.succeed(fake) }
    }),
    Chat.layer({
      slack: { api: "http://world.test/slack/api", bot: Option.some(fake), app: Option.none() },
      discord: { api: "http://world.test/discord/api/v10", token: Option.some(fake), gateway: Option.none() },
      intercom: { api: "http://world.test/intercom", token: Option.some(fake) }
    }),
    Jira.layer({ api: "http://world.test/jira", token: fake })
  ).pipe(Layer.provide(client))

export const runsRepo = RunsRepo.layer.pipe(Layer.provide(testDatabase), Layer.orDie)

const services = (client: Layer.Layer<HttpClient.HttpClient>) => {
  const outside = outsideWith(client)

  const workflows = Layer.mergeAll(
    InspectLayer,
    AskLayer,
    LabelLayer,
    ReplyLayer,
    TriageLayer,
    ThreadLayer,
    ChangeLayer,
    ReviewLayer,
    CodexReviewLayer,
    IssueTriageLayer
  ).pipe(Layer.provide(Layer.mergeAll(fakeBoxes, outside, runsRepo, fakeAgent)))

  return Layer.mergeAll(workflows, outside, runsRepo, fakeBoxes, fakeAgent, BunHttpPlatform.layer).pipe(
    Layer.provideMerge(WorkflowEngine.layerMemory),
    Layer.provideMerge(Recorded.layer),
    Layer.provideMerge(Layer.mergeAll(BunServices.layer, BunCrypto.layer))
  )
}

const Json = Schema.fromJsonString(Schema.Any)

const respond = Effect.fnUntraced(function* (response: Response) {
  const text = yield* Effect.promise(() => response.text())
  const json = yield* Schema.decodeEffect(Json)(text).pipe(Effect.orElseSucceed(() => null))

  return { status: response.status, text, json }
})

const withRepos = (names: ReadonlyArray<string>): State => ({
  ...initialState,
  repos: [
    ...initialState.repos,
    ...initialState.repos
      .filter((repo) => repo.name === "shop")
      .flatMap((shop) => names.map((name) => ({ ...shop, name, pulls: [] })))
  ]
})

export const tetherWith = Effect.fnUntraced(function* (
  overrides: Partial<HookOptions>,
  repos: ReadonlyArray<string> = []
) {
  const tetherTarget = yield* Ref.make(Option.none<Target>())
  const worldTarget = yield* Ref.make(Option.none<Target>())
  const counter = yield* Random.nextIntBetween(1_000_000, 900_000_000)
  const saved = yield* Schema.encodeEffect(Schema.fromJsonString(State))({ ...withRepos(repos), counter })

  const world = World.layerFile("/world.json").pipe(
    Layer.provide(
      FileSystem.layerNoop({ readFileString: () => Effect.succeed(saved), writeFileString: () => Effect.void })
    )
  )

  const worldContext = yield* Layer.build(
    Layer.merge(world, Layer.succeed(HttpClient.HttpClient, forward(Ref.get(tetherTarget), "http://tether.test")))
  )

  const worldWeb = HttpRouter.toWebHandler(worldRoutes({ tether: "http://tether.test", secret: "s3cret" }), {
    disableLogger: true
  })

  yield* Effect.addFinalizer(() => Effect.promise(worldWeb.dispose))
  yield* Ref.set(
    worldTarget,
    Option.some((request: Request) => worldWeb.handler(request, worldContext))
  )

  const context = yield* Layer.build(
    services(Layer.succeed(HttpClient.HttpClient, forward(Ref.get(worldTarget), "http://world.test")))
  )

  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(Routes({ ...options, ...overrides }), ConsoleRoutes({ assets: "/nowhere" })),
    {
      disableLogger: true
    }
  )

  yield* Effect.addFinalizer(() => Effect.promise(web.dispose))
  yield* Ref.set(
    tetherTarget,
    Option.some((request: Request) => web.handler(request, context))
  )

  const send = Effect.fnUntraced(function* (
    target: Target,
    url: string,
    method: string,
    body: unknown,
    headers: Readonly<Record<string, string>>
  ) {
    const encoded =
      body === undefined
        ? undefined
        : Predicate.isString(body)
          ? body
          : yield* Schema.encodeEffect(Json)(body).pipe(Effect.orDie)

    const response = yield* Effect.promise(() =>
      target(
        new Request(url, {
          method,
          headers: { "content-type": "application/json", ...headers },
          ...(encoded === undefined ? {} : { body: encoded })
        })
      )
    )

    return yield* respond(response)
  })

  return {
    context,
    recorded: Context.get(context, Recorded),
    tether: (method: string, path: string, body?: unknown, headers: Readonly<Record<string, string>> = {}) =>
      send((request) => web.handler(request, context), `http://tether.test${path}`, method, body, headers),
    world: (method: string, path: string, body?: unknown) =>
      send((request) => worldWeb.handler(request, worldContext), `http://world.test${path}`, method, body, {})
  }
})

export const tether = tetherWith({})
