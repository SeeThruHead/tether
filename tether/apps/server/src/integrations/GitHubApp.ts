import { GitHubLogin } from "../Forge.ts"
import {
  Array,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Redacted,
  Ref,
  Schema,
  String
} from "effect"
import { Base64, Base64Url } from "effect/encoding"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { IntegrationsError } from "./Integration.ts"

export const AppId = Schema.Int.pipe(Schema.brand("GitHubAppId"))

export type AppId = typeof AppId.Type

export const InstallationId = Schema.Int.pipe(Schema.brand("GitHubInstallationId"))

export type InstallationId = typeof InstallationId.Type

export const AppKey = Schema.fromJsonString(Schema.Struct({ id: AppId, slug: Schema.String, pem: Schema.String }))

export type AppKey = typeof AppKey.Type

const Installation = Schema.Struct({ id: InstallationId, account: Schema.Struct({ login: GitHubLogin }) })

const AccessToken = Schema.Struct({ token: Schema.String })

const Repository = Schema.Struct({
  name: Schema.String,
  owner: Schema.Struct({ login: Schema.String }),
  private: Schema.Boolean
})

const Repositories = Schema.Struct({ repositories: Schema.Array(Repository) })

export type InstalledRepo = { readonly owner: string; readonly repo: string; readonly private: boolean }

const lifetime = Duration.minutes(50)

const failed = (action: string) => (cause: { readonly message: string }) =>
  new IntegrationsError({ action, detail: cause.message, cause })

const problem = (fallback: string) => (thrown: Option.Option<Error>) => ({
  message: Option.match(thrown, { onNone: () => fallback, onSome: (error) => error.message })
})

const thrownError = Option.liftPredicate(Predicate.isError)

const jsonPart = (value: Schema.Json) =>
  Effect.map(Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(value), (text) => Base64Url.encode(text))

const lengthOf = (size: number): ReadonlyArray<number> => {
  if (size < 128) return [size]

  if (size < 256) return [0x81, size]

  return [0x82, Math.floor(size / 256), size % 256]
}

const der = (tag: number, body: ReadonlyArray<number>): ReadonlyArray<number> => [
  tag,
  ...lengthOf(body.length),
  ...body
]

const rsaEncryption = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]

const pkcs8Of = (pkcs1: Uint8Array): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(der(0x30, [...der(0x02, [0]), ...der(0x30, rsaEncryption), ...der(0x04, [...pkcs1])]))

const pemBody = (pem: string) => String.replaceAll(/-----[A-Z ]+-----|\s/g, "")(pem)

const privateKey = Effect.fnUntraced(function* (app: AppKey) {
  const bytes = yield* Effect.fromResult(Base64.decode(pemBody(app.pem)))

  const pkcs8: Uint8Array<ArrayBuffer> = String.includes("BEGIN RSA PRIVATE KEY")(app.pem)
    ? pkcs8Of(bytes)
    : Uint8Array.from(bytes)

  return yield* Effect.tryPromise({
    try: () => crypto.subtle.importKey("pkcs8", pkcs8, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]),
    catch: (cause) => problem("the key could not be loaded")(thrownError(cause))
  })
})

const signed = Effect.fnUntraced(
  function* (app: AppKey) {
    const millis = yield* Clock.currentTimeMillis
    const seconds = Math.floor(millis / 1000)
    const header = yield* jsonPart({ alg: "RS256", typ: "JWT" })
    const claims = yield* jsonPart({ iat: seconds - 60, exp: seconds + 540, iss: `${app.id}` })
    const body = `${header}.${claims}`
    const key = yield* privateKey(app)

    const signature = yield* Effect.tryPromise({
      try: () => crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body)),
      catch: (cause) => problem("the key could not sign")(thrownError(cause))
    })

    return `${body}.${Base64Url.encode(new Uint8Array(signature))}`
  },
  Effect.mapError(failed("sign a GitHub App token"))
)

const keyOf = (key: Redacted.Redacted) =>
  Effect.mapError(Schema.decodeEffect(AppKey)(Redacted.value(key)), failed("read the GitHub App's key"))

type Minted = { readonly token: Redacted.Redacted; readonly until: number }

export class GitHubApps extends Context.Service<
  GitHubApps,
  {
    token(key: Redacted.Redacted): Effect.Effect<Redacted.Redacted, IntegrationsError>
    repos(key: Redacted.Redacted): Effect.Effect<ReadonlyArray<InstalledRepo>, IntegrationsError>
  }
>()("tether/server/GitHubApps") {
  static readonly layer = (options: { readonly api: string }) =>
    Layer.effect(
      GitHubApps,
      Effect.gen(function* () {
        const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk)
        const minted = yield* Ref.make<ReadonlyArray<readonly [AppId, Minted]>>([])

        const call = <S extends Schema.Top>(method: "GET" | "POST", path: string, bearer: string, schema: S) =>
          HttpClientRequest.make(method)(`${options.api}${path}`).pipe(
            HttpClientRequest.bearerToken(bearer),
            HttpClientRequest.acceptJson,
            http.execute,
            Effect.flatMap(HttpClientResponse.schemaBodyJson(schema))
          )

        const mint = Effect.fnUntraced(function* (app: AppKey) {
          const jwt = yield* signed(app)

          const installations = yield* call("GET", "/app/installations", jwt, Schema.Array(Installation)).pipe(
            Effect.mapError(failed(`list the installations of ${app.slug}`))
          )

          const installation = yield* Effect.fromOption(Array.head(installations)).pipe(
            Effect.mapError(
              () =>
                new IntegrationsError({
                  action: `find where ${app.slug} is installed`,
                  detail: "it is not installed on any account; install it from its GitHub page"
                })
            )
          )

          const access = yield* call(
            "POST",
            `/app/installations/${installation.id}/access_tokens`,
            jwt,
            AccessToken
          ).pipe(Effect.mapError(failed(`mint a token for ${app.slug}`)))

          const now = yield* Clock.currentTimeMillis
          const fresh = { token: Redacted.make(access.token), until: now + Duration.toMillis(lifetime) }
          yield* Ref.update(minted, (all) => [...Array.filter(all, ([id]) => id !== app.id), [app.id, fresh] as const])

          return fresh.token
        })

        const token = Effect.fn("GitHubApps.token")(function* (key: Redacted.Redacted) {
          const app = yield* keyOf(key)
          const now = yield* Clock.currentTimeMillis
          const known = yield* Ref.get(minted)

          const cached = Option.filter(
            Option.map(
              Array.findFirst(known, ([id]) => id === app.id),
              ([, found]) => found
            ),
            (found) => found.until > now
          )

          return yield* Option.match(cached, {
            onNone: () => mint(app),
            onSome: (found) => Effect.succeed(found.token)
          })
        })

        const repos = Effect.fn("GitHubApps.repos")(function* (key: Redacted.Redacted) {
          const access = yield* token(key)

          const listed = yield* call(
            "GET",
            "/installation/repositories?per_page=100",
            Redacted.value(access),
            Repositories
          ).pipe(Effect.mapError(failed("list the repositories the GitHub App can see")))

          return Array.map(listed.repositories, (repository) => ({
            owner: repository.owner.login,
            repo: repository.name,
            private: repository.private
          }))
        })

        return GitHubApps.of({ token, repos })
      })
    )
}

export const basicFor = (user: string, token: Redacted.Redacted) =>
  Redacted.make(`Basic ${Base64.encode(`${user}:${Redacted.value(token)}`)}`)
