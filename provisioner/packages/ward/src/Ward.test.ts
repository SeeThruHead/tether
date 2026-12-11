import { BunServices } from "@effect/platform-bun"
import * as BunSocket from "@effect/platform-bun/BunSocket"
import { describe, expect, it } from "@effect/vitest"
import {
  Context,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
  String
} from "effect"
import { Base64 } from "effect/encoding"
import {
  FetchHttpClient,
  HttpBody,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse
} from "effect/http"
import { Socket } from "effect/socket"
import * as Certificates from "./Certificates.ts"
import * as Git from "./Git.ts"
import * as GitHub from "./GitHub.ts"
import * as Http from "./Http.ts"
import * as Policy from "./Policy.ts"
import { Token } from "./Token.ts"
import { type Decision, Ward } from "./Ward.ts"

class Calls extends Context.Service<Calls, Ref.Ref<ReadonlyArray<HttpClientRequest.HttpClientRequest>>>()(
  "test/Calls"
) {
  static readonly layer = Layer.effect(Calls, Ref.make<ReadonlyArray<HttpClientRequest.HttpClientRequest>>([]))
}

const forwarded = Effect.flatMap(Effect.service(Calls), Ref.get)

const token = (text: string) => Token.make(text)

const DenialBody = Schema.fromJsonString(Schema.Struct({ message: Schema.String }))

const policy = Policy.make<undefined>({
  intercept: ["api.github.com", "uploads.github.com"],
  tunnel: [],
  rules: [
    Policy.allow(Http.any(Http.reads, GitHub.query)),
    Policy.deny(GitHub.mutation("createPullRequest"), { because: "tether opens pull requests." }),
    Policy.deny(
      Git.pushes(() => true),
      { because: "own branch only." }
    )
  ]
})

const unreachable = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request }) }))

const answered = (request: HttpClientRequest.HttpClientRequest) =>
  Effect.succeed(
    HttpClientResponse.fromWeb(
      request,
      new Response("from upstream", { status: 200, headers: { "x-upstream": "yes" } })
    )
  )

const recordingClient = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const calls = yield* Calls

    return HttpClient.make((request) =>
      Ref.update(calls, (seen) => [...seen, request]).pipe(
        Effect.andThen(String.endsWith("/broken")(request.url) ? unreachable(request) : answered(request))
      )
    )
  })
)

const wardLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()

    return Ward.layer({
      port: 0,
      advertise: "127.0.0.1",
      directory
    })
  })
)

const testLayer = wardLayer.pipe(
  Layer.provideMerge(recordingClient),
  Layer.provideMerge(Calls.layer),
  Layer.provideMerge(BunServices.layer)
)

const bunInit = (proxy: string, ca: string): BunFetchRequestInit => ({ proxy, tls: { ca } })

const asPropfind = (base: typeof globalThis.fetch): typeof globalThis.fetch =>
  Object.assign(
    (...[input, init]: Parameters<typeof globalThis.fetch>) => base(input, { ...init, method: "PROPFIND" }),
    {
      preconnect: base.preconnect
    }
  )

const through = (proxy: string, ca: string) =>
  Effect.fnUntraced(
    function* (request: HttpClientRequest.HttpClientRequest) {
      const client = yield* HttpClient.HttpClient
      const response = yield* client.execute(request)

      return { status: response.status, text: yield* response.text, headers: response.headers }
    },
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, bunInit(proxy, ca))
  )

const admitted = Effect.gen(function* () {
  const ward = yield* Ward

  const proxy = yield* ward.admit({
    box: "box-1",
    token: token("tok"),
    policy,
    context: undefined,
    credentials: [{ hosts: ["api.github.com"], authorization: Redacted.make("token real") }]
  })

  return through(proxy, ward.authority)
})

const firstDecisions = Effect.fnUntraced(function* (count: number) {
  const ward = yield* Ward

  return yield* Effect.forkScoped(Stream.runCollect(Stream.take(ward.decisions, count)))
})

const connectHead = Effect.fnUntraced(function* (admission: string, target: string, user: string) {
  const proxy = new URL(admission)
  const client = yield* BunSocket.makeNet({ host: "127.0.0.1", port: Number(proxy.port) })
  const write = yield* client.writer

  const reading = yield* Effect.forkScoped(
    Socket.toStream(client).pipe(
      Stream.decodeText(),
      Stream.catch(() => Stream.empty),
      Stream.mkString
    )
  )

  yield* write.write(
    `CONNECT ${target} HTTP/1.1\r\nProxy-Authorization: Basic ${Base64.encode(`${user}:ward`)}\r\n\r\n`
  )

  return yield* Fiber.join(reading)
})

const zero = String.repeat(40)("0")

const receivePack = (ref: string) => {
  const command = `${zero} ${String.repeat(40)("1")} ${ref}\0 report-status\n`

  return `${String.padStart(4, "0")((command.length + 4).toString(16))}${command}0000`
}

describe("Ward", () => {
  it.live("lets a box's own credential through on a read when the ward holds none, as registry tokens need", () =>
    Effect.gen(function* () {
      const ward = yield* Ward

      const proxy = yield* ward.admit({
        box: "box-0",
        token: token("bare"),
        policy,
        context: undefined,
        credentials: []
      })

      yield* through(
        proxy,
        ward.authority
      )(HttpClientRequest.get("https://api.github.com/user", { headers: { authorization: "token placeholder" } }))
      const [call] = yield* forwarded

      expect(call?.headers["authorization"]).toBe("token placeholder")
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("forwards an allowed call with the real credential and without the box's", () =>
    Effect.gen(function* () {
      const request = yield* admitted

      const response = yield* request(
        HttpClientRequest.get("https://api.github.com/user", { headers: { authorization: "token placeholder" } })
      )

      const [call] = yield* forwarded

      expect([response.status, response.text, response.headers["x-upstream"]]).toEqual([200, "from upstream", "yes"])
      expect(call?.url).toBe("https://api.github.com/user")
      expect(call?.headers["authorization"]).toBe("token real")
      expect(call?.headers["proxy-authorization"]).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("refuses to forward an allowed call whose method is not an HTTP method it knows", () =>
    Effect.gen(function* () {
      const ward = yield* Ward

      const proxy = yield* ward.admit({
        box: "box-2",
        token: token("odd"),
        policy: Policy.make<undefined>({
          intercept: ["api.github.com"],
          tunnel: [],
          rules: [Policy.allow(() => true)]
        }),
        context: undefined,
        credentials: []
      })

      const response = yield* through(
        proxy,
        ward.authority
      )(HttpClientRequest.get("https://api.github.com/files")).pipe(
        Effect.provideServiceEffect(
          FetchHttpClient.Fetch,
          Effect.map(Effect.service(FetchHttpClient.Fetch), asPropfind)
        )
      )

      expect([response.status, response.text]).toEqual([405, "ward: PROPFIND is not an HTTP method the ward forwards"])
      const calls = yield* forwarded
      expect(calls).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("answers a denied call itself, with the message, and never calls upstream", () =>
    Effect.gen(function* () {
      const decisions = yield* firstDecisions(1)
      const request = yield* admitted

      const response = yield* request(
        HttpClientRequest.post("https://api.github.com/graphql").pipe(
          HttpClientRequest.bodyJsonUnsafe({ query: "mutation { createPullRequest(input: {}) { id } }" })
        )
      )

      expect(response.status).toBe(403)
      const denial = yield* Schema.decodeEffect(DenialBody)(response.text)
      const calls = yield* forwarded
      const decided = yield* Fiber.join(decisions)

      expect(denial).toEqual({
        message: "Blocked by tether's ward: tether opens pull requests."
      })
      expect(calls).toEqual([])
      expect(Array.from(decided)).toMatchObject<ReadonlyArray<Partial<Decision>>>([
        { box: "box-1", outcome: "denied", target: "POST api.github.com/graphql" }
      ])
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("refuses a host the policy does not name, and a named host on a port it does not name", () =>
    Effect.gen(function* () {
      const decisions = yield* firstDecisions(2)
      const ward = yield* Ward

      const admission = yield* ward.admit({
        box: "box-r",
        token: token("refused"),
        policy,
        context: undefined,
        credentials: []
      })

      const unnamed = yield* connectHead(admission, "example.com:443", "refused")
      const otherPort = yield* connectHead(admission, "api.github.com:22", "refused")
      const joined = yield* Fiber.join(decisions)
      const decided = Array.from(joined)

      expect(unnamed).toContain("403 Forbidden")
      expect(unnamed).toContain("this run may not reach example.com.")
      expect(otherPort).toContain("this run may not reach api.github.com:22.")
      expect(decided).toMatchObject([
        { outcome: "refused", target: "CONNECT example.com:443" },
        { outcome: "refused", target: "CONNECT api.github.com:22" }
      ])
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("asks a box it does not know for credentials", () =>
    Effect.gen(function* () {
      const ward = yield* Ward

      const admission = yield* ward.admit({
        box: "box-2",
        token: token("known"),
        policy,
        context: undefined,
        credentials: []
      })

      const reply = yield* connectHead(admission, "api.github.com:443", "stranger")

      expect(reply).toContain("407")
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("only speaks CONNECT", () =>
    Effect.gen(function* () {
      const request = yield* admitted

      expect((yield* request(HttpClientRequest.get("http://api.github.com/user"))).status).toBe(405)
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("tunnels a host it may reach without reading the traffic", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const authority = yield* Certificates.authority(directory)
      const leaf = yield* Certificates.leaf(directory, "local", ["localhost"])

      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({ port: 0, hostname: "127.0.0.1", tls: leaf, fetch: () => new Response("direct") })
        ),
        (running) => Effect.promise(() => running.stop(true))
      )

      const ward = yield* Ward

      const proxy = yield* ward.admit({
        box: "box-3",
        token: token("tunnel"),
        policy: Policy.combine(policy, Policy.make<undefined>({ tunnel: [`localhost:${server.port}`] })),
        context: undefined,
        credentials: []
      })

      const response = yield* through(proxy, authority.cert)(HttpClientRequest.get(`https://localhost:${server.port}/`))

      expect([response.status, response.text]).toEqual([200, "direct"])
      const calls = yield* forwarded
      expect(calls).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live(
    "drops the box's own credentials on a write the ward holds none for, and forwards the rest and the body",
    () =>
      Effect.gen(function* () {
        const request = yield* admitted
        yield* request(
          HttpClientRequest.post("https://uploads.github.com/graphql", {
            headers: { authorization: "token box", cookie: "session=box", "x-api-key": "box", "x-request-id": "kept" }
          }).pipe(HttpClientRequest.bodyJsonUnsafe({ query: "query { viewer { login } }" }))
        )
        const [call] = yield* forwarded

        expect(call?.headers["authorization"]).toBeUndefined()
        expect(call?.headers["cookie"]).toBeUndefined()
        expect(call?.headers["x-api-key"]).toBeUndefined()
        expect(call?.headers["x-request-id"]).toBe("kept")
        expect(call?.body._tag).toBe("Uint8Array")
        expect(call?.body instanceof HttpBody.Uint8Array ? call.body.contentType : "").toBe("application/json")
      }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("injects an API key in the header the credential names, in place of the box's own on a write", () =>
    Effect.gen(function* () {
      const ward = yield* Ward

      const proxy = yield* ward.admit({
        box: "box-key",
        token: token("key"),
        policy: Policy.combine(
          policy,
          Policy.make<undefined>({
            intercept: ["api.anthropic.com"],
            rules: [Policy.allow((call) => call.host === "api.anthropic.com")]
          })
        ),
        context: undefined,
        credentials: [{ hosts: ["api.anthropic.com"], authorization: Redacted.make("sk-real"), header: "x-api-key" }]
      })

      yield* through(
        proxy,
        ward.authority
      )(
        HttpClientRequest.post("https://api.anthropic.com/v1/messages", {
          headers: { "x-api-key": "tether-ward", authorization: "Bearer box", "anthropic-version": "2023-06-01" }
        }).pipe(HttpClientRequest.bodyJsonUnsafe({ model: "claude" }))
      )
      const [call] = yield* forwarded

      expect(call?.headers["x-api-key"]).toBe("sk-real")
      expect(call?.headers["authorization"]).toBeUndefined()
      expect(call?.headers["anthropic-version"]).toBe("2023-06-01")
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("keeps a box's newer admission when an older one for the same token closes", () =>
    Effect.gen(function* () {
      const ward = yield* Ward

      const admission = (credential: string) =>
        ward.admit({
          box: "box-again",
          token: token("again"),
          policy,
          context: undefined,
          credentials: [{ hosts: ["api.github.com"], authorization: Redacted.make(credential) }]
        })

      const older = yield* Scope.make()
      yield* Scope.provide(admission("token old"), older)
      const proxy = yield* admission("token new")
      yield* Scope.close(older, Exit.void)
      yield* through(proxy, ward.authority)(HttpClientRequest.get("https://api.github.com/user"))
      const [call] = yield* forwarded

      expect(call?.headers["authorization"]).toBe("token new")
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("answers 502 when the upstream cannot be reached", () =>
    Effect.gen(function* () {
      const request = yield* admitted

      expect((yield* request(HttpClientRequest.get("https://api.github.com/broken"))).status).toBe(502)
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("refuses a git push in git's own report format", () =>
    Effect.gen(function* () {
      const request = yield* admitted

      const response = yield* request(
        HttpClientRequest.post("https://api.github.com/o/r/git-receive-pack").pipe(
          HttpClientRequest.bodyText(receivePack("refs/heads/main"))
        )
      )

      expect([response.status, response.headers["content-type"]]).toEqual([
        200,
        "application/x-git-receive-pack-result"
      ])
      expect(response.text).toContain("ng refs/heads/main blocked by tether's ward")
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("waits for a CONNECT head split across packets and passes on bytes sent with it", () =>
    Effect.gen(function* () {
      const echo = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: (socket, data) => void socket.write(data) } })
        ),
        (server) => Effect.sync(() => server.stop(true))
      )

      const ward = yield* Ward

      const admission = yield* ward.admit({
        box: "box-4",
        token: token("raw"),
        policy: Policy.combine(policy, Policy.make<undefined>({ tunnel: [`127.0.0.1:${echo.port}`] })),
        context: undefined,
        credentials: []
      })

      const proxy = new URL(admission)
      const client = yield* BunSocket.makeNet({ host: "127.0.0.1", port: Number(proxy.port) })
      const write = yield* client.writer

      const reading = yield* Effect.forkScoped(
        Socket.toStream(client).pipe(
          Stream.decodeText(),
          Stream.scan(
            () => "",
            (seen: string, text: string) => `${seen}${text}`
          ),
          Stream.takeUntil(String.endsWith("ping")),
          Stream.runLast
        )
      )

      yield* write.write(
        `CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\nProxy-Authorization: Basic ${Base64.encode("raw:ward")}`
      )
      yield* Effect.sleep("50 millis")
      yield* write.write("\r\n\r\nping")

      const read = yield* Fiber.join(reading)
      expect(read).toEqual(Option.some("HTTP/1.1 200 Connection Established\r\n\r\nping"))
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )

  it.live("fails to admit a box whose certificate cannot be issued", () =>
    Effect.gen(function* () {
      const ward = yield* Ward

      const error = yield* Effect.flip(
        ward.admit({
          box: "box-5",
          token: token("bad"),
          policy: Policy.make({ intercept: [""] }),
          context: undefined,
          credentials: []
        })
      )

      expect([error._tag, error.message]).toEqual(["WardError", "the ward could not admit box-5"])
    }).pipe(Effect.scoped, Effect.provide(testLayer))
  )
})
