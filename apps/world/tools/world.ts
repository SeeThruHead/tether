import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { Config, Effect, Layer } from "effect"
import { FetchHttpClient, HttpRouter } from "effect/http"
import { Apis } from "../src/Apis.ts"
import { HelpCenter } from "../src/HelpCenter.ts"
import { Page } from "../src/Page.ts"
import { Scenarios } from "../src/Scenarios.ts"
import { World } from "../src/World.ts"

const main = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Number("WORLD_PORT").pipe(Config.withDefault(7800))
    const tether = yield* Config.String("TETHER_URL").pipe(Config.withDefault("http://localhost:7700"))
    const secret = yield* Config.String("TETHER_HOOK_SECRET")
    const home = yield* Config.String("HOME")

    return HttpRouter.serve(Layer.mergeAll(Apis, HelpCenter, Page, Scenarios({ tether, secret }))).pipe(
      Layer.provide(BunHttpServer.layer({ port, idleTimeout: 0 })),
      Layer.provide(World.layerFile(`${home}/.local/state/tether/world.json`)),
      Layer.provide(BunServices.layer),
      Layer.provide(FetchHttpClient.layer)
    )
  })
)

BunRuntime.runMain(Layer.launch(main))
