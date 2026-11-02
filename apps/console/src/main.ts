import { ConsoleRpcs } from "@tether/api"
import { Clock, Effect, Layer, Schedule, Schema, Stream, String } from "effect"
import { Runtime } from "foldkit"
import * as Subscription from "foldkit/subscription"
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc"
import { Socket } from "effect/socket"
import { Message } from "./app/messages.ts"
import { initial, type Model } from "./app/model.ts"
import { Model as ModelSchema } from "./app/model.ts"
import { update } from "./app/update.ts"
import { view } from "./app/view.ts"

const socketUrl = `${globalThis.location.protocol === "https:" ? "wss" : "ws"}://${globalThis.location.host}/console/rpc`

const Protocol = RpcClient.layerProtocolSocket({ retryTransientErrors: true }).pipe(
  Layer.provide(Socket.layerWebSocket(socketUrl)),
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
  Layer.provide(RpcSerialization.layerJson)
)

const live = <A>(
  open: (client: RpcClient.FromGroup<typeof ConsoleRpcs, RpcClientError.RpcClientError>) => Stream.Stream<A, unknown>
) =>
  Stream.unwrap(Effect.map(RpcClient.make(ConsoleRpcs), open)).pipe(
    Stream.retry(Schedule.spaced("2 seconds")),
    Stream.orDie
  )

const runsDependencies = (model: Model) => ({ query: model.route._tag === "Runs" ? model.query : null })

const runDependencies = (model: Model) => ({ id: model.route._tag === "Run" ? model.route.id : null })

const subscriptions = Subscription.make<Model, Message, RpcClient.Protocol>()((entry) => ({
  runs: entry(
    { query: Schema.NullOr(Schema.String) },
    {
      modelToDependencies: runsDependencies,
      dependenciesToStream: ({ query }) =>
        query === null
          ? Stream.empty
          : live((client) => client.watchRuns({ query })).pipe(Stream.map((runs) => Message.GotRuns({ runs })))
    }
  ),
  run: entry(
    { id: Schema.NullOr(Schema.String) },
    {
      modelToDependencies: runDependencies,
      dependenciesToStream: ({ id }) =>
        id === null
          ? Stream.empty
          : live((client) => client.watchRun({ id })).pipe(Stream.map((detail) => Message.GotRun({ detail })))
    }
  ),
  search: entry(
    { typed: Schema.String },
    {
      modelToDependencies: (model: Model) => ({ typed: model.typed }),
      dependenciesToStream: ({ typed }) =>
        Stream.fromEffect(Effect.as(Effect.sleep("250 millis"), Message.Searched({ query: typed })))
    }
  ),
  clock: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () =>
        Stream.tick("1 second").pipe(
          Stream.mapEffect(() => Effect.map(Clock.currentTimeMillis, (now) => Message.Ticked({ now })))
        )
    }
  ),
  hash: entry(
    {},
    {
      modelToDependencies: () => ({}),
      dependenciesToStream: () =>
        Stream.fromEventListener(globalThis, "hashchange").pipe(
          Stream.map(() => Message.Navigated({ hash: globalThis.location.hash }))
        )
    }
  )
}))

const opened = (model: Model, message: Message) => {
  const next = update(model, message)
  if (message._tag === "Opened") globalThis.history.pushState(null, "", `#/runs/${message.id}`)
  return next
}

Runtime.run(
  Runtime.makeApplication({
    Model: ModelSchema,
    init: () => ({
      model: initial(globalThis.location.hash, performance.timeOrigin + performance.now()),
      commands: []
    }),
    update: opened,
    view: (model, h) => ({
      title: model.route._tag === "Run" ? `run ${String.slice(0, 8)(model.route.id)} · tether` : "tether runs",
      body: view(model, h)
    }),
    subscriptions,
    devTools: { show: "Development", Message, excludeFromHistory: ["Ticked"] },
    container: document.getElementById("app"),
    resources: Protocol
  })
)
