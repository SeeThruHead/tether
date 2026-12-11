import { Effect, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { RunsRepo } from "./RunsRepo.ts"

const Query = Schema.Struct({ q: Schema.optionalKey(Schema.String) })
const RunPath = Schema.Struct({ id: Schema.String })
const AssetPath = Schema.Struct({ file: Schema.String })

const failed = (error: { readonly message: string }) =>
  Effect.succeed(HttpServerResponse.text(error.message, { status: 500 }))

const safeFile = /^[\w.-]+$/

export const ConsoleRoutes = (options: { readonly assets: string }) =>
  Layer.mergeAll(
    HttpRouter.add("GET", "/", HttpServerResponse.redirect("/console/")),
    HttpRouter.add(
      "GET",
      "/console",
      HttpServerResponse.file(`${options.assets}/index.html`).pipe(Effect.catch(failed))
    ),
    HttpRouter.add(
      "GET",
      "/console/assets/:file",
      Effect.gen(function* () {
        const path = yield* HttpRouter.schemaPathParams(AssetPath)

        if (!safeFile.test(path.file)) return HttpServerResponse.text("not found", { status: 404 })

        return yield* HttpServerResponse.file(`${options.assets}/assets/${path.file}`)
      }).pipe(Effect.catch(failed))
    ),
    HttpRouter.add(
      "GET",
      "/console/api/runs/:id",
      Effect.gen(function* () {
        const path = yield* HttpRouter.schemaPathParams(RunPath)
        const found = yield* (yield* RunsRepo).find(path.id)

        return HttpServerResponse.jsonUnsafe(Option.getOrNull(found))
      }).pipe(Effect.catch(failed))
    ),
    HttpRouter.add(
      "GET",
      "/console/api/runs",
      Effect.gen(function* () {
        const query = yield* HttpServerRequest.schemaSearchParams(Query)
        const repo = yield* RunsRepo
        const runs = yield* repo.search(query.q ?? "", 200)

        return HttpServerResponse.jsonUnsafe(runs)
      }).pipe(Effect.catch(failed))
    )
  )
