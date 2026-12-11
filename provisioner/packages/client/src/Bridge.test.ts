import { describe, expect, it } from "@effect/vitest"
import { Effect, Option, PlatformError, Ref, Sink, Stdio, Stream } from "effect"
import { Socket } from "effect/socket"
import { BoxName } from "./Boxes.ts"
import * as Bridge from "./Bridge.ts"

type Script = (socket: Bun.ServerWebSocket, opening: string) => void

const echo = (socket: Bun.ServerWebSocket, frame: Uint8Array) => {
  socket.send(frame)
}

const provisioner = (script: Script) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("no", { status: 400 })),
        websocket: {
          message: (socket, frame) => (typeof frame === "string" ? script(socket, frame) : echo(socket, frame))
        }
      })
    ),
    (server) => Effect.promise(() => server.stop(true))
  )

const decoder = new TextDecoder()

const captured = (into: Ref.Ref<string>) =>
  Sink.forEach((chunk: string | Uint8Array) =>
    Ref.update(into, (all) => all + (typeof chunk === "string" ? chunk : decoder.decode(chunk)))
  )

const broken = Sink.fail(
  PlatformError.systemError({ module: "Stdio", method: "stdout", _tag: "Unknown", cause: "closed" })
)

const relayed = Effect.fnUntraced(function* (
  script: Script,
  options: { readonly stdin?: string; readonly brokenStdout?: boolean } = {}
) {
  const server = yield* provisioner(script)
  const stdout = yield* Ref.make("")
  const stderr = yield* Ref.make("")

  const stdio = Stdio.layerTest({
    stdin: options.stdin === undefined ? Stream.empty : Stream.make(new TextEncoder().encode(options.stdin)),
    stdout: () => (options.brokenStdout ? broken : captured(stdout)),
    stderr: () => captured(stderr)
  })

  const code = yield* Bridge.relay(`ws://127.0.0.1:${server.port}${Bridge.path}`, {
    name: BoxName.make("tether-run"),
    command: ["pi-env"]
  }).pipe(Effect.provide([stdio, Socket.layerWebSocketConstructorGlobal]))

  const out = yield* Ref.get(stdout)
  const err = yield* Ref.get(stderr)

  return { code, stdout: out, stderr: err }
}, Effect.scoped)

const closed = (code: number, closeReason?: string) =>
  new Socket.SocketError({ reason: new Socket.SocketCloseError({ code, ...(closeReason ? { closeReason } : {}) }) })

describe("the attach bridge", () => {
  it("finds the attach socket next to the provisioner's RPC endpoint", () => {
    expect(Bridge.url("http://provisioner:7710/rpc")).toBe("ws://provisioner:7710/attach")
    expect(Bridge.url("https://boxes.example.com/rpc")).toBe("wss://boxes.example.com/attach")
  })

  it("reads the command's exit code from a normal close and nothing from any other end", () => {
    expect(Bridge.exitCodeOf(closed(1000, "3"))).toEqual(Option.some(3))
    expect(Bridge.exitCodeOf(closed(1000, "done"))).toEqual(Option.none())
    expect(Bridge.exitCodeOf(closed(1000))).toEqual(Option.none())
    expect(Bridge.exitCodeOf(closed(1006, "3"))).toEqual(Option.none())
    expect(
      Bridge.exitCodeOf(new Socket.SocketError({ reason: new Socket.SocketOpenError({ kind: "Unknown", cause: "x" }) }))
    ).toEqual(Option.none())
    expect(Bridge.exited(0).reason).toBe("0")
  })

  it.live(
    "sends the box and command first, writes text frames to stderr and binary ones to stdout, and exits with the code the close carries",
    () =>
      Effect.gen(function* () {
        const result = yield* relayed(
          (socket, opening) => {
            if (opening === Bridge.endOfInput) return socket.close(1000, "7")
            socket.send(`${opening}\n`)
          },
          { stdin: "from tether" }
        )

        expect(result).toEqual({
          code: 7,
          stdout: "from tether",
          stderr: '{"name":"tether-run","command":["pi-env"]}\n'
        })
      })
  )

  it.live("says it lost the box's stdio when the socket ends without an exit code", () =>
    Effect.gen(function* () {
      const result = yield* relayed((socket) => socket.close(4000, "gone"))

      expect(result.code).toBe(Bridge.failedExitCode)
      expect(result.stderr).toBe("lost the box's stdio: 4000: gone\n")
    })
  )

  it.live("ends with the bridge's own exit code when it cannot write the box's output", () =>
    Effect.gen(function* () {
      const result = yield* relayed(() => undefined, { stdin: "x", brokenStdout: true })

      expect(result.code).toBe(Bridge.failedExitCode)
    })
  )

  it.live("says where it could not connect", () =>
    Effect.gen(function* () {
      const stderr = yield* Ref.make("")
      const stdio = Stdio.layerTest({ stdin: Stream.empty, stdout: () => Sink.drain, stderr: () => captured(stderr) })

      const code = yield* Bridge.relay("ws://127.0.0.1:9/attach", {
        name: BoxName.make("tether-run"),
        command: []
      }).pipe(Effect.provide([stdio, Socket.layerWebSocketConstructorGlobal]))

      const err = yield* Ref.get(stderr)

      expect(code).toBe(Bridge.failedExitCode)
      expect(err).toContain("could not open the attach socket at ws://127.0.0.1:9/attach")
    })
  )
})
