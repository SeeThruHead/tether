import { fileURLToPath } from "node:url"
import { Effect, Option, Predicate, Schema, Stdio, Stream } from "effect"
import { Socket } from "effect/socket"
import { BoxName } from "./Boxes.ts"

export const path = "/attach"

export const Open = Schema.Struct({ name: BoxName, command: Schema.Array(Schema.String) })

export type Open = typeof Open.Type

export const OpenFrame = Schema.fromJsonString(Open)

export const endOfInput = "eof"

export const failedExitCode = 255

export const exited = (code: number) => new Socket.CloseEvent(1000, `${code}`)

const ExitCode = Schema.NumberFromString.pipe(Schema.check(Schema.isInt()))

const exitReason = (error: Socket.SocketError): Option.Option<string> => {
  if (!Predicate.isTagged(error.reason, "SocketCloseError")) return Option.none()

  if (error.reason.code !== 1000) return Option.none()

  return Option.fromNullishOr(error.reason.closeReason)
}

export const exitCodeOf = (error: Socket.SocketError): Option.Option<number> =>
  Option.flatMap(exitReason(error), Schema.decodeUnknownOption(ExitCode))

export const url = (rpcUrl: string): string => {
  const parsed = new URL(path, rpcUrl)

  return `${parsed.protocol === "https:" ? "wss:" : "ws:"}//${parsed.host}${parsed.pathname}`
}

export const script = fileURLToPath(new URL("../tools/attach.ts", import.meta.url))

export const argv = (rpcUrl: string, name: BoxName, command: ReadonlyArray<string>): ReadonlyArray<string> => [
  process.execPath,
  script,
  url(rpcUrl),
  name,
  ...command
]

const frames = (reader: Socket.Reader) => Stream.flattenArray(Stream.fromEffectRepeat(reader.pull))

const reportFailure = Effect.fnUntraced(function* (line: string) {
  const stdio = yield* Stdio.Stdio
  yield* Effect.ignore(Stream.run(Stream.make(`${line}\n`), stdio.stderr()))

  return failedExitCode
})

export const relay = Effect.fn("Bridge.relay")(
  function* (to: string, open: Open) {
    const stdio = yield* Stdio.Stdio
    const socket = yield* Socket.makeWebSocket(to)
    const reader = yield* socket.reader
    const writer = yield* socket.writer
    const opening = yield* Effect.orDie(Schema.encodeEffect(OpenFrame)(open))
    yield* writer.write(opening)
    yield* stdio.stdin.pipe(
      Stream.runForEach((chunk) => writer.write(chunk)),
      Effect.andThen(writer.write(endOfInput)),
      Effect.ignore,
      Effect.forkScoped
    )

    return yield* frames(reader).pipe(
      Stream.runForEach((frame) =>
        Stream.run(Stream.make(frame), Predicate.isString(frame) ? stdio.stderr() : stdio.stdout())
      ),
      Effect.as(failedExitCode),
      Effect.catchTag("SocketError", (error) =>
        Option.match(exitCodeOf(error), {
          onNone: () => reportFailure(`lost the box's stdio: ${error.message}`),
          onSome: Effect.succeed
        })
      )
    )
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", () => Effect.succeed(failedExitCode)),
  (effect, to) =>
    Effect.catchTag(effect, "SocketError", (error) =>
      reportFailure(`could not open the attach socket at ${to}: ${error.message}`)
    )
)
