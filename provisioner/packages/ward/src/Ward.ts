import * as BunHttpServer from "@effect/platform-bun/BunHttpServer"
import * as BunSocket from "@effect/platform-bun/BunSocket"
import * as BunSocketServer from "@effect/platform-bun/BunSocketServer"
import {
  Array,
  Context,
  Effect,
  FileSystem,
  HashMap,
  Layer,
  Option,
  Path,
  PubSub,
  Redacted,
  Ref,
  Schema,
  type Scope,
  Stream
} from "effect"
import { HttpBody, HttpClient, HttpClientRequest, HttpMethod, HttpServerRequest, HttpServerResponse } from "effect/http"
import { ChildProcessSpawner } from "effect/process"
import type { NetAddress } from "effect/net"
import { Socket } from "effect/socket"
import * as Certificates from "./Certificates.ts"
import * as Connect from "./Connect.ts"
import * as Exchange from "./Exchange.ts"
import * as Http from "./Http.ts"
import type { Token } from "./Token.ts"
import { type Call, type Policy, type Route, Verdict, decide, hostOf, refusal, render, route } from "./Policy.ts"

export type Credential = {
  readonly hosts: ReadonlyArray<string>
  readonly authorization: Redacted.Redacted
  readonly header?: Exchange.CredentialHeader
}

export type Decision = {
  readonly box: string
  readonly outcome: "allowed" | "denied" | "tunnelled" | "refused"
  readonly target: string
  readonly message: Option.Option<string>
}

export type WardOptions = {
  readonly port: number
  readonly advertise: string
  readonly directory: string
}

export class WardError extends Schema.TaggedError<WardError, { readonly brand: unique symbol }>()("WardError", {
  box: Schema.String,
  cause: Schema.Defect()
}) {
  override get message() {
    return `the ward could not admit ${this.box}`
  }
}

type Gate = {
  readonly box: string
  readonly port: number
  readonly route: (host: string, port: number) => Route
  readonly judge: (call: Call) => Verdict
  readonly credential: (host: string) => Option.Option<Exchange.Injected>
}

const internalName = "ward.tether.internal"

const Listening = Schema.Struct({ port: Schema.Int })

const portOf = (address: NetAddress.SocketAddress) =>
  Effect.map(Schema.decodeUnknownEffect(Listening)(address), (found) => found.port).pipe(Effect.orDie)

export class Ward extends Context.Service<
  Ward,
  {
    readonly authority: string
    readonly decisions: Stream.Stream<Decision>
    admit<C>(admission: {
      readonly box: string
      readonly token: Token
      readonly policy: Policy<C>
      readonly context: C
      readonly credentials: ReadonlyArray<Credential>
    }): Effect.Effect<string, WardError, Scope.Scope>
  }
>()("tether/ward/Ward") {
  static readonly layer = (options: WardOptions) =>
    Layer.effect(
      Ward,
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient
        const ca = yield* Certificates.authority(options.directory)

        const services = yield* Effect.context<
          FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
        >()

        const gates = yield* Ref.make(HashMap.empty<Token, Gate>())
        const published = yield* PubSub.unbounded<Decision>()

        const record = (decision: Decision) => PubSub.publish(published, decision)

        const forward = (
          request: HttpServerRequest.HttpServerRequest,
          method: HttpMethod.HttpMethod,
          call: Call,
          gate: Gate
        ) =>
          client
            .execute(
              HttpClientRequest.make(method)(`https://${call.host}${request.url}`, {
                headers: Exchange.outbound(request.headers, gate.credential(call.host), Http.reads(call)),
                body:
                  call.body.length === 0
                    ? HttpBody.empty
                    : HttpBody.uint8Array(call.body, request.headers["content-type"])
              })
            )
            .pipe(
              Effect.map((response) =>
                HttpServerResponse.stream(response.stream, {
                  status: response.status,
                  headers: Exchange.inbound(response.headers)
                })
              ),
              Effect.catch((error) =>
                Effect.succeed(HttpServerResponse.text(`ward: ${error.message}`, { status: 502 }))
              )
            )

        const intercept = Effect.fnUntraced(function* (gate: Gate) {
          const request = yield* HttpServerRequest.HttpServerRequest
          const bytes = yield* request.arrayBuffer
          const body = new Uint8Array(bytes)
          const url = yield* Effect.fromOption(HttpServerRequest.toURL(request))
          const host = url.hostname
          const path = url.pathname
          const call: Call = { host, method: request.method, path, headers: request.headers, body }
          const verdict = gate.judge(call)
          const target = `${call.method} ${host}${path}`

          if (Verdict.$is("Deny")(verdict)) {
            yield* record({
              box: gate.box,
              outcome: "denied",
              target,
              message: Option.some(render(verdict.message))
            })

            return Exchange.denial(call, verdict.message)
          }

          const method = request.method

          if (!HttpMethod.isHttpMethod(method))
            return HttpServerResponse.text(`ward: ${method} is not an HTTP method the ward forwards`, { status: 405 })
          yield* record({ box: gate.box, outcome: "allowed", target, message: Option.none() })

          return yield* forward(request, method, call, gate)
        })

        const relay = Effect.fnUntraced(function* (
          pull: Effect.Effect<Array.NonEmptyReadonlyArray<Uint8Array>, Socket.SocketError>,
          write: Socket.Writer,
          rest: Uint8Array,
          upstream: Socket.Socket
        ) {
          const upstreamWriter = yield* upstream.writer

          const fromBox = Stream.make(rest).pipe(
            Stream.concat(Stream.fromEffectRepeat(pull).pipe(Stream.flattenIterable)),
            Stream.filter((chunk) => chunk.length > 0)
          )

          yield* write.write(Connect.established)
          yield* Effect.raceFirst(
            Stream.runForEach(fromBox, (chunk) => upstreamWriter.write(chunk)),
            Socket.toStream(upstream).pipe(Stream.runForEach((chunk) => write.write(chunk)))
          )
        })

        const connect = Effect.fnUntraced(
          function* (socket: Socket.Socket) {
            const pull = yield* Socket.readerBytes(socket)
            const write = yield* socket.writer
            const { head, rest } = yield* Connect.readHead(pull)
            const request = Connect.parse(head)
            const knownGates = yield* Ref.get(gates)

            const gate = Option.flatMap(request, (found) =>
              Option.flatMap(found.token, (token) => HashMap.get(knownGates, token))
            )

            if (Option.isNone(request))
              return yield* write.write(Connect.response("405 Method Not Allowed", "ward: CONNECT only"))

            if (Option.isNone(gate)) return yield* write.write(Connect.challenge)

            const { host, port } = request.value
            const choice = gate.value.route(host, port)
            const target = `CONNECT ${host}:${port}`

            if (choice === "refuse") {
              const message = render(refusal(host, port))
              yield* record({ box: gate.value.box, outcome: "refused", target, message: Option.some(message) })

              return yield* write.write(Connect.response("403 Forbidden", message))
            }

            if (choice === "tunnel")
              yield* record({ box: gate.value.box, outcome: "tunnelled", target, message: Option.none() })

            const upstream = yield* choice === "tunnel"
              ? BunSocket.makeNet({ host, port })
              : BunSocket.makeNet({ host: "127.0.0.1", port: gate.value.port })

            return yield* relay(pull, write, rest, upstream)
          },
          Effect.scoped,
          (effect) => Effect.ignore(effect, { log: "Debug" })
        )

        const server = yield* BunSocketServer.make({ port: options.port, host: "0.0.0.0" })
        const listening = yield* portOf(server.address)
        yield* Effect.forkScoped(server.run(connect))

        const admit = Effect.fn("Ward.admit")(
          function* <C>(admission: {
            readonly box: string
            readonly token: Token
            readonly policy: Policy<C>
            readonly context: C
            readonly credentials: ReadonlyArray<Credential>
          }) {
            const leaf = yield* Certificates.leaf(options.directory, admission.box, [
              internalName,
              ...Array.map(admission.policy.intercept, hostOf)
            ]).pipe(Effect.provide(services))

            const http = yield* BunHttpServer.make({ port: 0, hostname: "127.0.0.1", tls: leaf })

            const gate: Gate = {
              box: admission.box,
              port: yield* portOf(http.address),
              route: (host, port) => route(admission.policy, host, port),
              judge: (call) => decide(admission.policy, call, admission.context),
              credential: (host) =>
                Option.map(
                  Array.findFirst(admission.credentials, (credential) => Array.contains(credential.hosts, host)),
                  (found) => ({ header: found.header ?? "authorization", value: found.authorization })
                )
            }

            yield* http.serve(intercept(gate))
            yield* Ref.update(gates, HashMap.set(admission.token, gate))
            yield* Effect.addFinalizer(() =>
              Ref.update(gates, (all) =>
                Option.contains(HashMap.get(all, admission.token), gate) ? HashMap.remove(all, admission.token) : all
              )
            )

            return `http://${admission.token}:ward@${options.advertise}:${listening}`
          },
          (effect, admission) => Effect.mapError(effect, (cause) => new WardError({ box: admission.box, cause }))
        )

        return Ward.of({
          authority: ca.cert,
          decisions: Stream.fromPubSub(published),
          admit
        })
      })
    )
}
