import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Schema, Stdio } from "effect"
import { Socket } from "effect/socket"
import { BoxName } from "../src/Boxes.ts"
import * as Bridge from "../src/Bridge.ts"

const Args = Schema.TupleWithRest(Schema.Tuple([Schema.String, BoxName]), [Schema.String])

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio
  const args = yield* stdio.args
  const [to, name, ...command] = yield* Schema.decodeUnknownEffect(Args)(args)
  const code = yield* Bridge.relay(to, { name, command })

  return yield* Effect.sync(() => process.exit(code))
})

BunRuntime.runMain(main.pipe(Effect.provide([BunServices.layer, Socket.layerWebSocketConstructorGlobal])))
