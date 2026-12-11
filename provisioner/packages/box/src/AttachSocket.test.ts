import { BunHttpServer, BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { BoxName, Bridge } from "@tether/provisioner-client"
import { Runtime, SandboxError, SandboxName } from "@tether/sandbox"
import { Effect, FileSystem, Layer, Ref, Schedule, Schema, Sink, Stdio, Stream, String } from "effect"
import { FetchHttpClient, HttpClient, HttpRouter, HttpServer } from "effect/http"
import { NetAddress } from "effect/net"
import { Socket } from "effect/socket"
import { AttachSocket } from "./AttachSocket.ts"

const box = BoxName.make("tether-run")

const empty = BoxName.make("tether-empty")

const waiting = BoxName.make("tether-waiting")

const broken = BoxName.make("tether-broken")

const script = 'printf "%s " "$@"; cat; echo "from stderr" >&2; exit 3'

const unused = () => Effect.die("not used by the attach socket")

const runtime = Runtime.of({
  image: unused,
  find: unused,
  start: unused,
  resume: unused,
  exec: unused,
  remove: unused,
  upload: unused,
  rename: unused,
  seal: unused,
  unseal: unused,
  attach: (name, command) => {
    if (name === SandboxName.make(box)) return Effect.succeed(["sh", "-c", script, name, ...command])

    if (name === SandboxName.make(empty)) return Effect.succeed([])

    if (name === SandboxName.make(broken)) return Effect.die("the runtime broke")

    if (name === SandboxName.make(waiting))
      return Effect.succeed(["sh", "-c", 'cat > /dev/null; touch "$1"', name, ...command])

    return Effect.fail(new SandboxError({ action: `attach to ${name}`, detail: "no such box" }))
  }
})

const server = HttpRouter.serve(AttachSocket).pipe(
  Layer.provideMerge(BunHttpServer.layer({ port: 0 })),
  Layer.provide(Layer.succeed(Runtime, runtime)),
  Layer.provide(BunServices.layer)
)

const decoder = new TextDecoder()

const captured = (into: Ref.Ref<string>) =>
  Sink.forEach((chunk: string | Uint8Array) =>
    Ref.update(into, (all) => all + (typeof chunk === "string" ? chunk : decoder.decode(chunk)))
  )

const served = Effect.gen(function* () {
  const { address } = yield* HttpServer.HttpServer

  return NetAddress.isInetAddress(address) ? `ws://127.0.0.1:${address.port}${Bridge.path}` : ""
})

const rawSocket = Effect.fnUntraced(
  function* (to: string, first: Uint8Array) {
    const socket = yield* Socket.makeWebSocket(to)
    const reader = yield* socket.reader
    const writer = yield* socket.writer
    yield* writer.write(first)
    const frames = yield* Ref.make<ReadonlyArray<string | Uint8Array>>([])

    const ended = yield* Effect.flip(
      Effect.forever(Effect.flatMap(reader.pull, (batch) => Ref.update(frames, (all) => [...all, ...batch])))
    )

    const seen = yield* Ref.get(frames)

    return { frames: seen, ended: ended.message }
  },
  Effect.scoped,
  Effect.provide(Socket.layerWebSocketConstructorGlobal)
)

const hangUp = Effect.fnUntraced(
  function* (to: string, open: Bridge.Open) {
    const socket = yield* Socket.makeWebSocket(to)
    yield* socket.reader
    const writer = yield* socket.writer
    const opening = yield* Schema.encodeEffect(Bridge.OpenFrame)(open)
    yield* writer.write(opening)
    yield* writer.write(new Socket.CloseEvent(1000))
  },
  Effect.scoped,
  Effect.provide(Socket.layerWebSocketConstructorGlobal)
)

const relayed = Effect.fnUntraced(function* (name: BoxName, stdin: string) {
  const to = yield* served
  const stdout = yield* Ref.make("")
  const stderr = yield* Ref.make("")

  const stdio = Stdio.layerTest({
    stdin: Stream.make(new TextEncoder().encode(stdin)),
    stdout: () => captured(stdout),
    stderr: () => captured(stderr)
  })

  const code = yield* Bridge.relay(to, { name, command: ["serve", "--token", "abc"] }).pipe(
    Effect.provide([stdio, Socket.layerWebSocketConstructorGlobal])
  )

  const out = yield* Ref.get(stdout)
  const err = yield* Ref.get(stderr)

  return { code, stdout: out, stderr: err }
})

describe("the attach socket", () => {
  it.effect(
    "runs the box's attach command, pipes stdin to it and its stdout and stderr back, and ends with its exit code",
    () =>
      Effect.gen(function* () {
        const result = yield* relayed(box, "hello from tether")

        expect(result).toEqual({ code: 3, stdout: "serve --token abc hello from tether", stderr: "from stderr\n" })
      }).pipe(Effect.provide(server))
  )

  it.effect("tells the relay why it could not attach and ends with the bridge's own exit code", () =>
    Effect.gen(function* () {
      const result = yield* relayed(BoxName.make("tether-gone"), "")

      expect(result).toEqual({
        code: Bridge.failedExitCode,
        stdout: "",
        stderr: "could not attach to tether-gone: no such box\n"
      })
    }).pipe(Effect.provide(server))
  )

  it.effect("refuses a runtime that gives no command to run", () =>
    Effect.gen(function* () {
      const result = yield* relayed(empty, "")

      expect(result).toEqual({
        code: Bridge.failedExitCode,
        stdout: "",
        stderr: "could not attach to tether-empty: the runtime gave no command\n"
      })
    }).pipe(Effect.provide(server))
  )

  it.effect("tells the relay when the provisioner itself broke", () =>
    Effect.gen(function* () {
      const result = yield* relayed(broken, "")

      expect(result).toEqual({
        code: Bridge.failedExitCode,
        stdout: "",
        stderr: 'the attach socket failed: "the runtime broke"\n'
      })
    }).pipe(Effect.provide(server))
  )

  it.effect("wants the box and command before any input", () =>
    Effect.gen(function* () {
      const to = yield* served
      const result = yield* rawSocket(to, new Uint8Array([1]))

      expect(result).toEqual({
        frames: ["could not attach: the first frame must name the box and command\n"],
        ended: `1000: ${Bridge.failedExitCode}`
      })
    }).pipe(Effect.provide(server))
  )

  it.effect("answers a plain request with how to open the socket", () =>
    Effect.gen(function* () {
      const to = yield* served
      const response = yield* HttpClient.get(String.replace("ws:", "http:")(to))
      const text = yield* response.text

      expect(response.status).toBe(400)
      expect(text).toBe("open the attach socket as a WebSocket")
    }).pipe(Effect.provide([server, FetchHttpClient.layer]))
  )

  it.live("ends the command's input when the relay hangs up, so it does not wait forever", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const to = yield* served
      const directory = yield* fs.makeTempDirectoryScoped()
      const marker = `${directory}/ended`
      yield* hangUp(to, { name: waiting, command: [marker] })

      const ended = yield* fs
        .exists(marker)
        .pipe(Effect.repeat({ until: (found) => found, schedule: Schedule.spaced("20 millis"), times: 100 }))

      expect(ended).toBe(true)
    }).pipe(Effect.provide([server, BunServices.layer]), Effect.scoped)
  )
})
