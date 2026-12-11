import {
  Config,
  Context,
  Duration,
  Effect,
  FileSystem,
  flow,
  Layer,
  Option,
  Path,
  Redacted,
  Schedule,
  Schema,
  String as Str
} from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

export const BoatState = Schema.Literals([
  "init",
  "provisioning",
  "provisioned",
  "cloning",
  "ready",
  "idle",
  "running",
  "archiving",
  "archived",
  "error",
  "cancelled"
])

export type BoatState = typeof BoatState.Type

export const BoatSandbox = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.optionalKey(Schema.String),
  state: BoatState,
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
})

export type BoatSandbox = typeof BoatSandbox.Type

const SandboxEnvelope = Schema.Struct({ sandbox: BoatSandbox })

const ListEnvelope = Schema.Struct({
  sandboxes: Schema.Array(BoatSandbox),
  pageInfo: Schema.optionalKey(Schema.Struct({ nextCursor: Schema.NullOr(Schema.String), hasMore: Schema.Boolean }))
})

const Accepted = Schema.Struct({})

export const BoatCommandResult = Schema.Struct({
  exitCode: Schema.NullOr(Schema.Int),
  stdout: Schema.String,
  stderr: Schema.String,
  timedOut: Schema.Boolean
})

export type BoatCommandResult = typeof BoatCommandResult.Type

export const BoatSshKey = Schema.Struct({
  machineIp: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sshEndpoint: Schema.optionalKey(Schema.NullOr(Schema.String)),
  sshUser: Schema.NonEmptyString,
  hostKey: Schema.String
})

export type BoatSshKey = typeof BoatSshKey.Type

const ErrorEnvelope = Schema.Struct({ code: Schema.String, message: Schema.String })

export class BoatApiError extends Schema.TaggedError<BoatApiError, { readonly brand: unique symbol }>()(
  "BoatApiError",
  {
    status: Schema.NullOr(Schema.Int),
    code: Schema.String,
    detail: Schema.String,
    cause: Schema.Defect()
  }
) {
  override get message() {
    return `boat ${this.status ?? "request"} ${this.code}: ${this.detail}`
  }
}

export type BoatSize = "small" | "default" | "large" | "xlarge"

export type CreateBody = {
  readonly type: BoatSize
  readonly ttlSeconds: number
  readonly labels: Readonly<Record<string, string>>
  readonly name?: string
}

export type CommandBody = {
  readonly command: string
  readonly cwd?: string
  readonly timeoutSeconds: number
}

export type SandboxPage = {
  readonly sandboxes: ReadonlyArray<BoatSandbox>
  readonly nextCursor: Option.Option<string>
}

export class BoatNotConfigured extends Schema.TaggedError<BoatNotConfigured, { readonly brand: unique symbol }>()(
  "BoatNotConfigured",
  { detail: Schema.String, cause: Schema.Defect() }
) {
  override get message() {
    return `no boat API key: ${this.detail}; set BOAT_API_KEY or save the key in ~/.config/boat/api-key`
  }
}

const keyFilePath = Effect.gen(function* () {
  const path = yield* Path.Path

  return yield* Config.String("BOAT_API_KEY_FILE").pipe(
    Config.orElse(() => Config.String("HOME").pipe(Config.map((home) => path.join(home, ".config", "boat", "api-key"))))
  )
})

const keyFromFile = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem

  const file = yield* keyFilePath.pipe(
    Effect.mapError((cause) => new BoatNotConfigured({ detail: "HOME is not set, so there is no key file", cause }))
  )

  const contents = yield* fs
    .readFileString(file)
    .pipe(Effect.mapError((cause) => new BoatNotConfigured({ detail: `cannot read ${file}`, cause })))

  const key = Str.trim(contents)

  if (key.length === 0) return yield* new BoatNotConfigured({ detail: `${file} is empty`, cause: null })

  return Redacted.make(key)
})

export class BoatConfig extends Context.Service<
  BoatConfig,
  { readonly apiKey: Redacted.Redacted; readonly baseUrl: string }
>()("tether/devbox/boat/BoatConfig") {
  static readonly layer = Layer.effect(
    BoatConfig,
    Effect.gen(function* () {
      const fromEnv = yield* Config.option(Config.Redacted("BOAT_API_KEY")).pipe(Effect.orElseSucceed(Option.none))
      const apiKey = yield* Option.match(fromEnv, { onNone: () => keyFromFile, onSome: Effect.succeed })

      const baseUrl = yield* Config.String("BOAT_API_BASE").pipe(
        Config.withDefault("https://boat.dev/api/v1"),
        Effect.orDie
      )

      return BoatConfig.of({ apiKey, baseUrl })
    })
  )
}

const requestTimeout = Duration.seconds(30)

const labelParams = (labels: Readonly<Record<string, string>>): ReadonlyArray<readonly [string, string]> =>
  Object.entries(labels).map(([key, value]) => ["label", `${key}=${value}`] as const)

const transportError = (cause: Error): BoatApiError =>
  new BoatApiError({ status: null, code: "unreachable", detail: String(cause), cause })

const statusError = (status: number, body: Schema.Json): BoatApiError =>
  Schema.decodeUnknownOption(ErrorEnvelope)(body).pipe(
    Option.match({
      onNone: () => new BoatApiError({ status, code: "unexpected", detail: `HTTP ${status}`, cause: body }),
      onSome: (envelope) => new BoatApiError({ status, code: envelope.code, detail: envelope.message, cause: body })
    })
  )

const decodeOk =
  <S extends Schema.Constraint>(schema: S) =>
  (response: HttpClientResponse.HttpClientResponse) =>
    response.status < 400
      ? HttpClientResponse.schemaBodyJson(schema)(response).pipe(
          Effect.mapError(
            (cause) => new BoatApiError({ status: response.status, code: "decode", detail: String(cause), cause })
          )
        )
      : HttpClientResponse.schemaBodyJson(Schema.Json)(response).pipe(
          Effect.orElseSucceed(() => null),
          Effect.flatMap((body) => Effect.fail(statusError(response.status, body)))
        )

const send = <E extends Error, S extends Schema.Constraint>(
  client: HttpClient.HttpClient.With<E>,
  request: HttpClientRequest.HttpClientRequest,
  schema: S
): Effect.Effect<S["Type"], BoatApiError, S["DecodingServices"]> =>
  client.execute(request).pipe(Effect.mapError(transportError), Effect.flatMap(decodeOk(schema)))

const sandboxAt = (id: string) => `/sandboxes/${encodeURIComponent(id)}`

const untilCreated = {
  while: (error: BoatApiError) => error.code === "idempotency_in_progress",
  schedule: Schedule.spaced("2 seconds"),
  times: 30
}

export class BoatApi extends Context.Service<
  BoatApi,
  {
    create(body: CreateBody, idempotencyKey: string): Effect.Effect<BoatSandbox, BoatApiError>
    get(id: string): Effect.Effect<BoatSandbox, BoatApiError>
    list(
      labels: Readonly<Record<string, string>>,
      cursor: Option.Option<string>
    ): Effect.Effect<SandboxPage, BoatApiError>
    stop(id: string): Effect.Effect<void, BoatApiError>
    resume(id: string): Effect.Effect<void, BoatApiError>
    fork(
      id: string,
      labels: Readonly<Record<string, string>>,
      idempotencyKey: string
    ): Effect.Effect<BoatSandbox, BoatApiError>
    command(id: string, body: CommandBody): Effect.Effect<BoatCommandResult, BoatApiError>
    sshKey(id: string, key: string): Effect.Effect<BoatSshKey, BoatApiError>
  }
>()("tether/devbox/boat/BoatApi") {
  static readonly layerNoDeps = Layer.effect(
    BoatApi,
    Effect.gen(function* () {
      const config = yield* BoatConfig

      const authorized = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(
          flow(
            HttpClientRequest.prependUrl(config.baseUrl),
            HttpClientRequest.bearerToken(Redacted.value(config.apiKey)),
            HttpClientRequest.acceptJson
          )
        )
      )

      const retrying = authorized.pipe(
        HttpClient.transform((effect) => Effect.timeout(effect, requestTimeout)),
        HttpClient.retryTransient({ schedule: Schedule.exponential("250 millis"), times: 4 })
      )

      const create = Effect.fn("BoatApi.create")(function* (body: CreateBody, idempotencyKey: string) {
        const request = HttpClientRequest.post("/sandboxes").pipe(
          HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
          HttpClientRequest.bodyJsonUnsafe(body)
        )

        return (yield* send(retrying, request, SandboxEnvelope).pipe(Effect.retry(untilCreated))).sandbox
      })

      const get = Effect.fn("BoatApi.get")(function* (id: string) {
        return (yield* send(retrying, HttpClientRequest.get(sandboxAt(id)), SandboxEnvelope)).sandbox
      })

      const list = Effect.fn("BoatApi.list")(function* (
        labels: Readonly<Record<string, string>>,
        cursor: Option.Option<string>
      ) {
        const request = HttpClientRequest.get("/sandboxes").pipe(
          HttpClientRequest.setUrlParams([
            ["limit", "200"],
            ...labelParams(labels),
            ...Option.match(cursor, { onNone: () => [], onSome: (value) => [["cursor", value] as const] })
          ])
        )

        const page = yield* send(retrying, request, ListEnvelope)

        return {
          sandboxes: page.sandboxes,
          nextCursor: Option.fromNullishOr(page.pageInfo?.hasMore === true ? page.pageInfo.nextCursor : null)
        }
      })

      const stop = Effect.fn("BoatApi.stop")(function* (id: string) {
        yield* send(
          retrying,
          HttpClientRequest.post(`${sandboxAt(id)}/stop`).pipe(HttpClientRequest.bodyJsonUnsafe({})),
          Accepted
        )
      })

      const resume = Effect.fn("BoatApi.resume")(function* (id: string) {
        yield* send(
          retrying,
          HttpClientRequest.post(`${sandboxAt(id)}/resume`).pipe(HttpClientRequest.bodyJsonUnsafe({})),
          Accepted
        )
      })

      const fork = Effect.fn("BoatApi.fork")(function* (
        id: string,
        labels: Readonly<Record<string, string>>,
        idempotencyKey: string
      ) {
        const request = HttpClientRequest.post(`${sandboxAt(id)}/fork`).pipe(
          HttpClientRequest.setHeader("Idempotency-Key", idempotencyKey),
          HttpClientRequest.bodyJsonUnsafe({ labels })
        )

        return (yield* send(retrying, request, SandboxEnvelope).pipe(Effect.retry(untilCreated))).sandbox
      })

      const command = Effect.fn("BoatApi.command")(function* (id: string, body: CommandBody) {
        const request = HttpClientRequest.post(`${sandboxAt(id)}/commands`).pipe(HttpClientRequest.bodyJsonUnsafe(body))

        const once = authorized.pipe(
          HttpClient.transform((effect) =>
            Effect.timeout(effect, Duration.sum(Duration.seconds(body.timeoutSeconds), requestTimeout))
          )
        )

        return yield* send(once, request, BoatCommandResult)
      })

      const sshKey = Effect.fn("BoatApi.sshKey")(function* (id: string, key: string) {
        const request = HttpClientRequest.post(`${sandboxAt(id)}/sshkey`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ key })
        )

        return yield* send(retrying, request, BoatSshKey)
      })

      return BoatApi.of({ create, get, list, stop, resume, fork, command, sshKey })
    })
  )

  static readonly layer = this.layerNoDeps.pipe(Layer.provide([BoatConfig.layer, FetchHttpClient.layer]))
}
