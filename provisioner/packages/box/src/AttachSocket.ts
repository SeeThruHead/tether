import { Bridge, ProvisionerError } from "@tether/provisioner-client"
import { Runtime, SandboxName } from "@tether/sandbox"
import { Effect, Formatter, Predicate, Schema, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Socket } from "effect/socket"

const frames = (reader: Socket.Reader) => Stream.flattenArray(Stream.fromEffectRepeat(reader.pull))

const commandInput = (early: ReadonlyArray<Uint8Array | string>, reader: Socket.Reader) =>
  Stream.fromIterable(early).pipe(
    Stream.concat(frames(reader)),
    Stream.takeWhile(Predicate.isUint8Array),
    Stream.catchTag("SocketError", () => Stream.empty)
  )

const opening = Effect.fnUntraced(function* (first: Uint8Array | string) {
  if (!Predicate.isString(first))
    return yield* new ProvisionerError({ action: "attach", detail: "the first frame must name the box and command" })

  return yield* Schema.decodeEffect(Bridge.OpenFrame)(first)
})

const pipeCommand = Effect.fnUntraced(function* (reader: Socket.Reader, writer: Socket.Writer) {
  const runtime = yield* Runtime
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const [first, ...early] = yield* reader.pull
  const open = yield* opening(first)
  const [program, ...args] = yield* runtime.attach(SandboxName.make(open.name), open.command)

  if (program === undefined)
    return yield* new ProvisionerError({ action: `attach to ${open.name}`, detail: "the runtime gave no command" })
  const handle = yield* spawner.spawn(ChildProcess.make(program, args, { stdin: commandInput(early, reader) }))
  yield* Effect.all(
    [
      Stream.runForEach(handle.stdout, (chunk) => writer.write(chunk)),
      Stream.runForEach(Stream.decodeText(handle.stderr), (text) => writer.write(text))
    ],
    { concurrency: 2 }
  )
  const code = yield* handle.exitCode

  return Number(code)
})

const report = (writer: Socket.Writer, line: string) =>
  Effect.as(Effect.ignore(writer.write(`${line}\n`)), Bridge.failedExitCode)

export const serve = Effect.fn("AttachSocket.serve")(function* (socket: Socket.Socket) {
  const reader = yield* socket.reader
  const writer = yield* socket.writer

  const code = yield* pipeCommand(reader, writer).pipe(
    Effect.catch((error) => report(writer, error.message)),
    Effect.catchDefect((defect) => report(writer, `the attach socket failed: ${Formatter.format(defect)}`))
  )

  yield* Effect.ignore(writer.write(Bridge.exited(code)))
}, Effect.scoped)

export const AttachSocket = HttpRouter.add(
  "GET",
  Bridge.path,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest
    const socket = yield* request.upgrade
    yield* serve(socket)

    return HttpServerResponse.empty()
  }).pipe(
    Effect.catchTag("HttpServerError", () =>
      Effect.succeed(HttpServerResponse.text("open the attach socket as a WebSocket", { status: 400 }))
    )
  )
)
