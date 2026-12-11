import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { Agent, ClaudeCode, Mirror } from "@tether/agent"
import { ConsoleRpcs, Runs } from "@tether/client"
import {
  BoxesHandlers,
  type Limits,
  type SecretFiles,
  makeAwsProvisioner,
  makeDockerProvisioner,
  makePveProvisioner
} from "@tether/box"
import { Boxes as BoxesGroup, BoxesClient } from "@tether/provisioner-client"
import { type Runtime, SandboxError, defaultEgress } from "@tether/sandbox"
import { Ward } from "@tether/ward"
import { Array, Config, Duration, Effect, FileSystem, Layer, Option, Redacted, Schema, Stream, String } from "effect"
import { Base64 } from "effect/encoding"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { Otlp } from "effect/observability"
import { RpcSerialization, RpcServer, RpcTest } from "effect/rpc"
import { Socket } from "effect/socket"
import { Boxes, giteaHost, secrets } from "../src/Boxes.ts"
import { Chat, type Place } from "../src/chat/Chat.ts"
import { ChatListeners } from "../src/chat/Listeners.ts"
import { ConsoleRoutes } from "../src/Console.ts"
import { ConsoleHandlers } from "../src/ConsoleLive.ts"
import { Forges } from "../src/Forge.ts"
import { TimeZone } from "../src/Cron.ts"
import { GitHubApps } from "../src/integrations/GitHubApp.ts"
import type { IntegrationKind } from "../src/integrations/Integration.ts"
import {
  appRepos,
  bindings,
  fromIntegrations,
  integrationToken,
  seedFromEnvironment,
  seeds
} from "../src/integrations/IntegrationCredentials.ts"
import { Integrations } from "../src/integrations/Integrations.ts"
import { IntegrationsRepo } from "../src/integrations/IntegrationsRepo.ts"
import { SecretKey } from "../src/integrations/SecretKey.ts"
import { Sources } from "../src/integrations/Sources.ts"
import { RunsHandlers } from "../src/Handlers.ts"
import { Routes } from "../src/Hooks.ts"
import { Jira } from "../src/Jira.ts"
import { database, journal } from "../src/JournalRepo.ts"
import { RunsRepo } from "../src/RunsRepo.ts"
import { settingsFromSecret } from "../src/Secrets.ts"
import { NightlyReviews } from "../src/Nightly.ts"
import { MorningSummary } from "../src/Morning.ts"
import { FailedRunAnnouncer } from "../src/Announce.ts"
import { RoomAgent, RoomChannel, Rooms, roomsTokenOf } from "../src/Rooms.ts"
import { GiteaWatch } from "../src/Watch.ts"
import { AskLayer } from "../src/workflows/Ask.ts"
import { InspectLayer } from "../src/workflows/Inspect.ts"
import { LabelLayer } from "../src/workflows/Label.ts"
import { ChangeLayer } from "../src/workflows/Change.ts"
import { ReplyLayer } from "../src/workflows/Reply.ts"
import { ReviewLayer } from "../src/workflows/Review.ts"
import { CodexReviewLayer } from "../src/workflows/CodexReview.ts"
import { IssueTriageLayer } from "../src/workflows/Issue.ts"
import { IssueWatch } from "../src/Issues.ts"
import { ThreadLayer } from "../src/workflows/Thread.ts"
import { TriageLayer } from "../src/workflows/Triage.ts"

const basic = (user: string, token: Redacted.Redacted) =>
  Redacted.make(`Basic ${Base64.encode(`${user}:${Redacted.value(token)}`)}`)

const fake = Redacted.make("fake-token")

const settings = Config.all({
  home: Config.String("HOME"),
  github: Config.Redacted("GITHUB_TOKEN").pipe(Config.withDefault(Redacted.make("no-github"))),
  gitea: Config.Redacted("TETHER_GITEA_TOKEN"),
  hookSecret: Config.Redacted("TETHER_HOOK_SECRET"),
  database: Config.Redacted("TETHER_DATABASE_URL").pipe(
    Config.withDefault(Redacted.make("postgres://tether:tether@localhost:5433/tether"))
  ),
  otlp: Config.String("OTEL_EXPORTER_OTLP_ENDPOINT").pipe(Config.withDefault("http://localhost:4318")),
  model: Config.String("TETHER_MODEL").pipe(Config.withDefault("gpt-6-sol")),
  chatModel: Config.String("TETHER_CHAT_MODEL").pipe(Config.withDefault("gpt-6-luna")),
  port: Config.Number("TETHER_PORT").pipe(Config.withDefault(7700)),
  wardPort: Config.Number("TETHER_WARD_PORT").pipe(Config.withDefault(7701)),
  reviewRepos: Config.String("TETHER_REVIEW_REPOS").pipe(Config.withDefault("")),
  reviewModel: Config.String("TETHER_REVIEW_MODEL").pipe(Config.withDefault("gpt-6-astra")),
  reviewCron: Config.String("TETHER_REVIEW_CRON").pipe(Config.withDefault("0 2 * * *")),
  codexRepos: Config.String("TETHER_CODEX_REPOS").pipe(Config.withDefault("")),
  codexSource: Config.String("TETHER_CODEX_SOURCE").pipe(Config.withDefault("sth/engineering-codex@draft")),
  codexModel: Config.String("TETHER_CODEX_MODEL").pipe(Config.withDefault("gpt-6-astra")),
  publicUrl: Config.String("TETHER_PUBLIC_URL").pipe(Config.withDefault("https://tether.sthloc.vip")),
  summaryChannel: Config.option(Config.String("TETHER_SUMMARY_CHANNEL")),
  summaryCron: Config.String("TETHER_SUMMARY_CRON").pipe(Config.withDefault("0 8 * * *")),
  roomsUrl: Config.option(Config.String("TETHER_ROOMS_URL")),
  roomsToken: Config.option(Config.Redacted("TETHER_ROOMS_TOKEN").pipe(Config.map(roomsTokenOf))),
  roomsChannel: Config.String("TETHER_ROOMS_CHANNEL").pipe(
    Config.withDefault("homelab"),
    Config.map((name) => RoomChannel.make(name))
  ),
  roomsMention: Config.String("TETHER_ROOMS_MENTION").pipe(
    Config.withDefault("chief-of-staff"),
    Config.map((name) => RoomAgent.make(name))
  ),
  timeZone: Config.String("TETHER_TIME_ZONE").pipe(
    Config.orElse(() => Config.String("TZ")),
    Config.withDefault("America/Toronto")
  ),
  advertise: Config.String("TETHER_WARD_GATE").pipe(Config.withDefault(defaultEgress.gate)),
  pool: Config.Number("TETHER_POOL").pipe(Config.withDefault(2)),
  provisioner: Config.String("TETHER_PROVISIONER").pipe(Config.withDefault("docker")),
  provisionerUrl: Config.option(Config.String("TETHER_PROVISIONER_URL")),
  boxCpus: Config.Number("TETHER_BOX_CPUS").pipe(Config.withDefault(4)),
  boxMemoryGiB: Config.Number("TETHER_BOX_MEMORY_GIB").pipe(Config.withDefault(8)),
  pveApi: Config.String("TETHER_PVE_API").pipe(Config.withDefault("https://192.168.0.27:8006/api2/json")),
  pveNode: Config.String("TETHER_PVE_NODE").pipe(Config.withDefault("pve1")),
  pveTokenId: Config.String("TETHER_PVE_TOKEN_ID").pipe(Config.withDefault("tether@pve!tether")),
  pveToken: Config.option(Config.Redacted("TETHER_PVE_TOKEN")),
  pveBase: Config.Number("TETHER_PVE_BASE").pipe(Config.withDefault(9000)),
  pveWard: Config.String("TETHER_PVE_WARD").pipe(Config.withDefault("192.168.0.29")),
  pveSource: Config.String("TETHER_PVE_SOURCE").pipe(Config.withDefault("192.168.0.29")),
  awsRegion: Config.String("AWS_REGION").pipe(Config.withDefault("us-east-1")),
  awsEndpoint: Config.option(Config.String("TETHER_AWS_ENDPOINT")),
  awsVpc: Config.String("TETHER_AWS_VPC").pipe(Config.withDefault("")),
  awsSubnet: Config.String("TETHER_AWS_SUBNET").pipe(Config.withDefault("")),
  awsSource: Config.String("TETHER_AWS_SOURCE").pipe(Config.withDefault("")),
  awsBaseImage: Config.String("TETHER_AWS_BASE_IMAGE").pipe(Config.withDefault("")),
  awsBaseUser: Config.String("TETHER_AWS_BASE_USER").pipe(Config.withDefault("admin")),
  awsWard: Config.String("TETHER_AWS_WARD").pipe(Config.withDefault("")),
  awsAddress: Config.Literals(["private", "public"], "TETHER_AWS_ADDRESS").pipe(Config.withDefault("private")),
  awsSpot: Config.Boolean("TETHER_AWS_SPOT").pipe(Config.withDefault(false)),
  stateBucket: Config.option(Config.String("TETHER_STATE_BUCKET")),
  watch: Config.String("TETHER_WATCH").pipe(Config.withDefault("sth/tether-playground,sth/acme-billing")),
  checkInSeconds: Config.Number("TETHER_CHECK_IN_SECONDS").pipe(Config.withDefault(86400)),
  checkIns: Config.Number("TETHER_CHECK_INS").pipe(Config.withDefault(3)),
  reviewReminderSeconds: Config.Number("TETHER_REVIEW_REMINDER_SECONDS").pipe(Config.withDefault(86400)),
  world: Config.String("TETHER_WORLD").pipe(Config.withDefault("http://localhost:7800")),
  githubApi: Config.String("TETHER_GITHUB_API").pipe(Config.withDefault("https://api.github.com")),
  secretKey: Config.option(Config.Redacted("TETHER_SECRET_KEY")),
  openbaoAddress: Config.option(Config.String("TETHER_OPENBAO_ADDR")),
  openbaoToken: Config.option(Config.Redacted("TETHER_OPENBAO_TOKEN")),
  consoleAssets: Config.String("TETHER_CONSOLE_ASSETS").pipe(Config.withDefault(`${process.cwd()}/../console/dist`)),
  productRepo: Config.String("TETHER_PRODUCT_REPO").pipe(
    Config.withDefault("https://gitea.sthloc.vip/sth/acme-billing")
  ),
  slackBot: Config.option(Config.Redacted("TETHER_SLACK_BOT_TOKEN")),
  slackApp: Config.option(Config.Redacted("TETHER_SLACK_APP_TOKEN")),
  discord: Config.option(Config.Redacted("TETHER_DISCORD_TOKEN"))
})

const part = (parts: ReadonlyArray<string>, index: number, fallback: string) =>
  Option.getOrElse(Array.get(parts, index), () => fallback)

const placeIn = (text: string): Option.Option<Place> => {
  const [platform, channel] = String.split(":")(String.trim(text))

  if (platform !== "discord" && platform !== "slack") return Option.none()

  if (channel === undefined || channel === "") return Option.none()

  return Option.some({ platform, channel, thread: "" })
}

const sourceIn = (text: string) => {
  const at = String.split("@")(String.trim(text))
  const path = String.split("/")(part(at, 0, ""))

  return { owner: part(path, 0, ""), repo: part(path, 1, ""), ref: part(at, 1, "main") }
}

const reposIn = (list: string) =>
  Array.flatMap(String.split(",")(list), (entry) => {
    const [owner, repo] = String.split("/")(String.trim(entry))

    return owner === undefined || repo === undefined || owner === "" ? [] : [{ owner, repo }]
  })

const logDecisions = Layer.effectDiscard(
  Effect.gen(function* () {
    const ward = yield* Ward
    yield* Effect.forkScoped(
      Stream.runForEach(ward.decisions, (decision) =>
        Effect.logInfo(`ward ${decision.outcome} ${decision.target}`).pipe(
          Effect.annotateLogs({
            box: decision.box,
            message: Option.getOrElse(decision.message, () => "")
          })
        )
      )
    )
  })
)

const pveProvisioner = Effect.fnUntraced(function* (config: Config.Success<typeof settings>) {
  const fs = yield* FileSystem.FileSystem
  const directory = `${config.home}/.config/tether`

  const token = yield* Effect.fromOption(config.pveToken).pipe(
    Effect.mapError(() => new SandboxError({ action: "start Proxmox boxes", detail: "TETHER_PVE_TOKEN is not set" }))
  )

  const publicKey = yield* fs.readFileString(`${directory}/box-key.pub`)

  return makePveProvisioner({
    api: config.pveApi,
    node: config.pveNode,
    tokenId: config.pveTokenId,
    token,
    ca: yield* fs.readFileString(`${directory}/pve-ca.pem`),
    pool: "tether",
    base: config.pveBase,
    ward: { host: config.pveWard, port: config.wardPort },
    source: config.pveSource,
    ssh: {
      binary: "ssh",
      scp: "scp",
      key: `${directory}/box-key`,
      publicKey: String.trim(publicKey)
    },
    wait: { tries: 90, every: "2 seconds" }
  })
})

const awsProvisioner = Effect.fnUntraced(function* (config: Config.Success<typeof settings>) {
  const fs = yield* FileSystem.FileSystem
  const directory = `${config.home}/.config/tether`
  const publicKey = yield* fs.readFileString(`${directory}/box-key.pub`)

  return makeAwsProvisioner({
    region: config.awsRegion,
    endpoint: config.awsEndpoint,
    credentials: Option.none(),
    vpc: config.awsVpc,
    subnet: config.awsSubnet,
    source: config.awsSource,
    base: { image: config.awsBaseImage, user: config.awsBaseUser },
    ward: { host: config.awsWard, port: config.wardPort },
    address: config.awsAddress,
    spot: config.awsSpot,
    size: { cpus: config.boxCpus, memoryGiB: config.boxMemoryGiB },
    keyName: "tether-box",
    ssh: { binary: "ssh", scp: "scp", key: `${directory}/box-key`, publicKey: String.trim(publicKey) },
    wait: { tries: 150, every: "2 seconds" }
  })
})

const docker = (config: Config.Success<typeof settings>) =>
  makeDockerProvisioner("docker", {
    ...defaultEgress,
    gate: config.advertise,
    ward: { host: "host.docker.internal", port: config.wardPort }
  })

const inProcess = <E, R>(runtime: Layer.Layer<Runtime | Limits | SecretFiles, E, R>) =>
  Layer.effect(BoxesClient, Effect.map(RpcTest.makeClient(BoxesGroup), BoxesClient.fromClient)).pipe(
    Layer.provide(BoxesHandlers),
    Layer.provide(runtime)
  )

const provisionerFor = (config: Config.Success<typeof settings>) => {
  if (Option.isSome(config.provisionerUrl)) return Effect.succeed(BoxesClient.layer(config.provisionerUrl.value))

  if (config.provisioner === "pve") return Effect.map(pveProvisioner(config), inProcess)

  if (config.provisioner === "aws") return Effect.map(awsProvisioner(config), inProcess)

  return Effect.succeed(inProcess(docker(config)))
}

const mirrorFor = (config: Config.Success<typeof settings>) =>
  Option.match(config.stateBucket, {
    onNone: () => Mirror.none,
    onSome: (bucket) =>
      Mirror.s3({
        bucket,
        prefix: "agent/",
        region: config.awsRegion,
        endpoint: config.awsEndpoint,
        credentials: Option.none()
      })
  })

const main = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* settings
    const timeZone = yield* Effect.orDie(Schema.decodeEffect(TimeZone)(config.timeZone))
    const http = FetchHttpClient.layer

    const telemetry = Otlp.layerJson({
      baseUrl: config.otlp,
      resource: { serviceName: "tether-server", serviceVersion: "0.0.0" }
    }).pipe(Layer.provide(http))

    const ward = Ward.layer({
      port: config.wardPort,
      advertise: config.advertise,
      directory: `${config.home}/.local/state/tether/ward`
    }).pipe(Layer.provide(http))

    const sql = database(config.database)

    const integrations = Integrations.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          IntegrationsRepo.layer.pipe(Layer.provide(sql), Layer.orDie),
          Option.match(config.secretKey, {
            onNone: () => SecretKey.missing,
            onSome: (key) => SecretKey.layer(key).pipe(Layer.orDie)
          }),
          Sources.layer({
            openbao: Option.zipWith(config.openbaoAddress, config.openbaoToken, (address, token) => ({
              address,
              token
            }))
          }).pipe(Layer.provide(http)),
          GitHubApps.layer({ api: config.githubApi }).pipe(Layer.provide(http))
        )
      )
    )

    const seeded = Layer.effectDiscard(
      seedFromEnvironment(seeds).pipe(
        Effect.catch((error) =>
          Effect.logWarning(`could not set up integrations from the environment: ${error.message}`)
        )
      )
    ).pipe(Layer.provideMerge(integrations))

    const credentials = fromIntegrations(bindings(secrets), {
      [secrets.githubApi]: Redacted.make(`token ${Redacted.value(config.github)}`),
      [secrets.githubGit]: basic("x-access-token", config.github),
      [secrets.gitea]: basic("tether-bot", config.gitea)
    }).pipe(Layer.provide(seeded))

    const mirror = mirrorFor(config)

    const claude = ClaudeCode.layer({ directory: `${config.home}/.local/state/tether/claude` }).pipe(
      Layer.provide(mirror)
    )

    const agent = Agent.layer({
      directory: `${config.home}/.local/state/tether/agent`,
      credentials: `${config.home}/.config/tether/credentials.json`,
      arch: process.arch === "arm64" ? "arm64" : "x64"
    }).pipe(Layer.provide(Layer.mergeAll(mirror, claude)))

    const forges = Layer.unwrap(
      Effect.gen(function* () {
        const context = yield* Effect.context<Integrations | GitHubApps>()

        const tokenFor = (kind: IntegrationKind, fallback: Redacted.Redacted) =>
          Effect.provide(
            Effect.map(
              integrationToken(kind, "forge"),
              Option.getOrElse(() => fallback)
            ),
            context
          )

        return Forges.layer({
          gitea: {
            api: `https://${giteaHost}/api/v1`,
            cloneBase: `https://${giteaHost}`,
            token: tokenFor("gitea", config.gitea)
          },
          github: {
            api: config.githubApi,
            cloneBase: "https://github.com",
            token: tokenFor("github-app", config.github)
          }
        })
      })
    ).pipe(Layer.provide(seeded), Layer.provide(http))

    const realSlack = Option.isSome(config.slackApp)

    const chat = Chat.layer({
      slack: {
        api: realSlack ? "https://slack.com/api" : `${config.world}/slack/api`,
        bot: realSlack ? config.slackBot : Option.some(fake),
        app: config.slackApp
      },
      discord: Option.match(config.discord, {
        onNone: () => ({ api: `${config.world}/discord/api/v10`, token: Option.some(fake), gateway: Option.none() }),
        onSome: (token) => ({
          api: "https://discord.com/api/v10",
          token: Option.some(token),
          gateway: Option.some("wss://gateway.discord.gg/?v=10&encoding=json")
        })
      }),
      intercom: { api: `${config.world}/intercom`, token: Option.some(fake) }
    }).pipe(Layer.provide(http))

    const jira = Jira.layer({ api: `${config.world}/jira`, token: fake }).pipe(Layer.provide(http))

    const runs = RunsRepo.layer.pipe(Layer.provide(sql), Layer.orDie)

    const provisioner = yield* provisionerFor(config)

    const boxes = Boxes.layer({
      pool: config.pool,
      limit: { cpus: config.boxCpus, memoryGiB: config.boxMemoryGiB },
      proxy: { host: config.advertise, port: config.wardPort }
    }).pipe(Layer.provideMerge(Layer.mergeAll(ward, credentials, provisioner, agent)), Layer.provide(http))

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
    ).pipe(Layer.provide(Layer.mergeAll(boxes, forges, chat, jira, runs)))

    const listeners = ChatListeners(config.chatModel).pipe(
      Layer.provide(Layer.mergeAll(chat, runs, Socket.layerWebSocketConstructorGlobal))
    )

    const rpc = RpcServer.layerHttp({ group: Runs, path: "/rpc", protocol: "http" }).pipe(
      Layer.provide(RunsHandlers),
      Layer.provide(RpcSerialization.layerNdjson)
    )

    const consoleRpc = RpcServer.layerHttp({ group: ConsoleRpcs, path: "/console/rpc", protocol: "websocket" }).pipe(
      Layer.provide(ConsoleHandlers),
      Layer.provide(RpcSerialization.layerJson)
    )

    const routes = Layer.mergeAll(
      rpc,
      consoleRpc,
      ConsoleRoutes({ assets: config.consoleAssets }),
      Routes({
        secret: config.hookSecret,
        model: config.model,
        chatModel: config.chatModel,
        productRepo: config.productRepo,
        helpCenter: `${config.world}/helpcenter`,
        checkInSeconds: config.checkInSeconds,
        reviewReminderSeconds: config.reviewReminderSeconds,
        checkIns: config.checkIns,
        channels: { C0ENG: "engineer", C0SUP: "support", C0PROD: "product", "4242": "engineer" }
      })
    )

    const server = HttpRouter.serve(routes).pipe(
      Layer.provide(BunHttpServer.layer({ port: config.port, idleTimeout: 0 })),
      Layer.provide(Layer.mergeAll(chat, runs))
    )

    const reviewed = reposIn(config.reviewRepos)

    const watched = Array.dedupeWith(
      [...reposIn(config.watch), ...reviewed],
      (a, b) => a.owner === b.owner && a.repo === b.repo
    )

    const watch = GiteaWatch({
      repos: watched,
      model: config.model,
      reviewSeconds: config.reviewReminderSeconds,
      every: "10 seconds",
      codex: {
        repos: reposIn(config.codexRepos),
        source: sourceIn(config.codexSource),
        model: config.codexModel,
        console: config.publicUrl
      }
    }).pipe(Layer.provide(Layer.mergeAll(forges, runs)))

    const nightly = NightlyReviews({
      repos: reviewed,
      model: config.reviewModel,
      cron: config.reviewCron,
      timeZone,
      checkInSeconds: config.reviewReminderSeconds,
      checkIns: config.checkIns
    }).pipe(Layer.provide(Layer.mergeAll(forges, runs)))

    const issues = Layer.unwrap(
      Effect.gen(function* () {
        const context = yield* Effect.context<Integrations | GitHubApps>()

        return IssueWatch({
          repos: Effect.provide(appRepos("issues"), context),
          model: config.chatModel,
          changeModel: config.model,
          console: config.publicUrl,
          every: "1 minute",
          checkInSeconds: config.reviewReminderSeconds,
          checkIns: config.checkIns
        })
      })
    ).pipe(Layer.provide(seeded), Layer.provide(Layer.mergeAll(forges, runs)))

    const roomsConfig = Option.all({ url: config.roomsUrl, token: config.roomsToken })

    const rooms = Option.match(roomsConfig, {
      onNone: () => Rooms.none,
      onSome: (access) => Rooms.layer(access).pipe(Layer.provide(http))
    })

    const roomsChannel = Option.as(roomsConfig, config.roomsChannel)
    const place = Option.flatMap(config.summaryChannel, placeIn)

    const summary =
      Option.isNone(place) && Option.isNone(roomsChannel)
        ? Layer.empty
        : MorningSummary({
            place,
            rooms: roomsChannel,
            cron: config.summaryCron,
            timeZone,
            console: config.publicUrl
          }).pipe(Layer.provide(Layer.mergeAll(chat, runs, rooms)))

    const announcer = Option.match(roomsChannel, {
      onNone: () => Layer.empty,
      onSome: (channel) =>
        FailedRunAnnouncer({
          channel,
          mention: config.roomsMention,
          console: config.publicUrl,
          every: Duration.seconds(30),
          lookBack: Duration.minutes(15)
        }).pipe(Layer.provide(Layer.mergeAll(runs, rooms)))
    })

    return Layer.mergeAll(
      server,
      workflows,
      watch,
      issues,
      nightly,
      summary,
      announcer,
      listeners,
      logDecisions.pipe(Layer.provide(boxes))
    ).pipe(Layer.provideMerge(journal), Layer.provide(sql), Layer.provide(telemetry))
  })
)

BunRuntime.runMain(
  Layer.launch(
    main.pipe(Layer.provide(settingsFromSecret), Layer.provide(Layer.mergeAll(BunServices.layer, BunCrypto.layer)))
  )
)
