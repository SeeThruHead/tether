import { Config, Context, Effect, Layer, Option, Redacted, Schema, String } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { IntegrationsError } from "./Integration.ts"

export type OpenBao = { readonly address: string; readonly token: Redacted.Redacted }

const KvRead = Schema.Struct({ data: Schema.Struct({ data: Schema.Record(Schema.String, Schema.String) }) })

const failed = (reference: string) => (cause: { readonly message: string }) =>
  new IntegrationsError({ action: `read ${reference}`, detail: cause.message, cause })

const split = (text: string, on: string): readonly [string, string] => {
  const at = String.indexOf(on)(text)

  return Option.match(at, {
    onNone: () => [text, ""],
    onSome: (index) => [String.slice(0, index)(text), String.slice(index + on.length)(text)]
  })
}

const fromEnv = (reference: string, name: string) => Effect.mapError(Config.Redacted(name), failed(reference))

export class Sources extends Context.Service<
  Sources,
  { resolve(reference: string): Effect.Effect<Redacted.Redacted, IntegrationsError> }
>()("tether/server/Sources") {
  static readonly layer = (options: { readonly openbao: Option.Option<OpenBao> }) =>
    Layer.effect(
      Sources,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient

        const fromOpenBao = Effect.fnUntraced(function* (reference: string, location: string) {
          const bao = yield* Effect.fromOption(options.openbao).pipe(
            Effect.mapError(
              () => new IntegrationsError({ action: `read ${reference}`, detail: "no OpenBao is configured" })
            )
          )

          const [path, field] = split(location, "#")
          const [mount, rest] = split(path, "/")

          const read = yield* HttpClientRequest.get(`${bao.address}/v1/${mount}/data/${rest}`).pipe(
            HttpClientRequest.setHeader("X-Vault-Token", Redacted.value(bao.token)),
            http.execute,
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.flatMap(HttpClientResponse.schemaBodyJson(KvRead)),
            Effect.mapError(failed(reference))
          )

          const value = read.data.data[field === "" ? "value" : field]

          if (value === undefined)
            return yield* new IntegrationsError({ action: `read ${reference}`, detail: `it has no field ${field}` })

          return Redacted.make(value)
        })

        const resolve = Effect.fn("Sources.resolve")(function* (reference: string) {
          const [scheme, location] = split(reference, ":")

          if (scheme === "env") return yield* fromEnv(reference, location)

          if (scheme === "openbao") return yield* fromOpenBao(reference, location)

          return yield* new IntegrationsError({
            action: `read ${reference}`,
            detail: "a reference starts with env: or openbao:"
          })
        })

        return Sources.of({ resolve })
      })
    )
}
