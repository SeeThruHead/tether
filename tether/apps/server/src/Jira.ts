import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"

export class JiraError extends Schema.TaggedError<JiraError, { readonly brand: unique symbol }>()("JiraError", {
  action: Schema.String,
  detail: Schema.String
}) {
  override get message() {
    return `Jira could not ${this.action}: ${this.detail}`
  }
}

const Issue = Schema.Struct({
  key: Schema.String,
  fields: Schema.Struct({
    summary: Schema.String,
    description: Schema.NullOr(Schema.String),
    priority: Schema.Struct({ name: Schema.String }),
    labels: Schema.Array(Schema.String)
  })
})

const failure = (action: string) => (cause: { readonly message: string }) =>
  new JiraError({ action, detail: cause.message })

export class Jira extends Context.Service<
  Jira,
  {
    issue(key: string): Effect.Effect<typeof Issue.Type, JiraError>
    comment(key: string, body: string): Effect.Effect<void, JiraError>
    update(
      key: string,
      fields: { readonly labels: ReadonlyArray<string>; readonly priority: string }
    ): Effect.Effect<void, JiraError>
  }
>()("tether/server/Jira") {
  static readonly layer = (options: { readonly api: string; readonly token: Redacted.Redacted }) =>
    Layer.effect(
      Jira,
      Effect.gen(function* () {
        const client = (yield* HttpClient.HttpClient).pipe(
          HttpClient.mapRequest(HttpClientRequest.prependUrl(`${options.api}/rest/api/3`)),
          HttpClient.mapRequest(HttpClientRequest.bearerToken(Redacted.value(options.token))),
          HttpClient.filterStatusOk
        )

        return Jira.of({
          issue: Effect.fn("Jira.issue")(function* (key) {
            return yield* client
              .get(`/issue/${key}`)
              .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Issue)), Effect.mapError(failure(`read ${key}`)))
          }),
          comment: Effect.fn("Jira.comment")(function* (key, body) {
            yield* HttpClientRequest.post(`/issue/${key}/comment`).pipe(
              HttpClientRequest.bodyJsonUnsafe({ body }),
              client.execute,
              Effect.mapError(failure(`comment on ${key}`))
            )
          }),
          update: Effect.fn("Jira.update")(function* (key, fields) {
            yield* HttpClientRequest.put(`/issue/${key}`).pipe(
              HttpClientRequest.bodyJsonUnsafe({
                fields: { labels: fields.labels, priority: { name: fields.priority } }
              }),
              client.execute,
              Effect.mapError(failure(`update ${key}`))
            )
          })
        })
      })
    )
}
