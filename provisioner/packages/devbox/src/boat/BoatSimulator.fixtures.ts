import { Context, Effect, Layer, Option, Predicate, Redacted, Ref, String as Str } from "effect"
import { HttpBody, HttpClient, HttpClientError, type HttpClientRequest, HttpClientResponse } from "effect/http"
import type { BoatState } from "./BoatApi.ts"
import { BoatConfig } from "./BoatApi.ts"

export type SimSandbox = {
  readonly id: string
  readonly name?: string
  readonly state: BoatState
  readonly error?: string
  readonly labels: Readonly<Record<string, string>>
  readonly upcoming: ReadonlyArray<BoatState>
}

export type Recorded = {
  readonly method: string
  readonly path: string
  readonly query: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

export type SimSshKey = {
  readonly machineIp?: string | null
  readonly sshEndpoint?: string | null
}

export type SimState = {
  readonly sandboxes: ReadonlyArray<SimSandbox>
  readonly requests: ReadonlyArray<Recorded>
  readonly nextId: number
  readonly startsLeft: number
  readonly startPath: ReadonlyArray<BoatState>
  readonly reachable: boolean
  readonly pageSize: number
  readonly commandResult: {
    readonly exitCode: number | null
    readonly stdout: string
    readonly stderr: string
    readonly timedOut: boolean
  }
  readonly sshKey: SimSshKey
  readonly expired: ReadonlyArray<string>
  readonly rawFailure: Option.Option<{ readonly status: number; readonly text: string }>
  readonly stillCreating: number
}

export const initialSim: SimState = {
  sandboxes: [],
  requests: [],
  nextId: 2,
  startsLeft: 100,
  startPath: ["provisioning", "ready"],
  reachable: true,
  pageSize: 200,
  commandResult: { exitCode: 0, stdout: "", stderr: "", timedOut: false },
  sshKey: { machineIp: "203.0.113.10", sshEndpoint: null },
  expired: [],
  rawFailure: Option.none(),
  stillCreating: 0
}

export class BoatSim extends Context.Service<BoatSim, Ref.Ref<SimState>>()("tether/devbox/boat/BoatSim") {
  static readonly layer = Layer.effect(BoatSim, Ref.make(initialSim))
}

const idAlphabet = "23456789abcdefghjkmnpqrstuvwxyz"

const idFor = (n: number): string =>
  `bx_${Array.from({ length: 8 }, (_, index) => idAlphabet[Math.floor(n / idAlphabet.length ** index) % idAlphabet.length] ?? "2").join("")}`

const wire = (sandbox: SimSandbox) => ({
  id: sandbox.id,
  ...(sandbox.name === undefined ? {} : { name: sandbox.name }),
  state: sandbox.state,
  error: sandbox.error ?? null,
  labels: sandbox.labels,
  desktopAvailable: false,
  snapshotAvailable: false
})

const errorBody = (status: number, code: string, message: string) => ({
  ok: false,
  type: "sandbox.error",
  status,
  code,
  message,
  requestId: "req_sim",
  error: { code, message, status }
})

type Reply = { readonly status: number; readonly body: unknown; readonly raw?: string }

const json = (status: number, body: unknown): Reply => ({ status, body })

const bodyOf = (request: HttpClientRequest.HttpClientRequest): unknown => {
  if (!(request.body instanceof HttpBody.Uint8Array)) return null

  return JSON.parse(new TextDecoder().decode(request.body.body))
}

const field = (value: unknown, key: string): unknown =>
  Predicate.isObject(value) ? Reflect.get(value, key) : undefined

const labelsOf = (value: unknown): Readonly<Record<string, string>> => {
  const labels = field(value, "labels")

  if (!Predicate.isObject(labels)) return {}

  return Object.fromEntries(
    Object.entries(labels).filter((entry): entry is [string, string] => Predicate.isString(entry[1]))
  )
}

const advance = (sandbox: SimSandbox): SimSandbox => {
  const [next, ...rest] = sandbox.upcoming

  if (next === undefined) return sandbox

  return { ...sandbox, state: next, upcoming: rest }
}

const matchesLabels = (wanted: ReadonlyArray<string>) => (sandbox: SimSandbox) =>
  wanted.every((pair) => {
    const [key, value = ""] = Str.split(pair, "=")

    return sandbox.labels[key] === value
  })

const route = (state: SimState, request: HttpClientRequest.HttpClientRequest, url: URL): readonly [SimState, Reply] => {
  const path = Str.replace(/^\/api\/v1/, "")(url.pathname)
  const segments = Str.split(path, "/").filter((part) => part.length > 0)
  const body = bodyOf(request)
  const [root, id, action] = segments

  if (root !== "sandboxes") return [state, json(404, errorBody(404, "not_found", "no route"))]

  if (id === undefined) return collection(state, request.method, url, body)

  if (state.expired.includes(id)) return [state, json(409, errorBody(409, "snapshot_data_expired", "data deleted"))]
  const found = state.sandboxes.find((sandbox) => sandbox.id === id)

  if (found === undefined) return [state, json(404, errorBody(404, "not_found", `no sandbox ${id}`))]

  return member(state, found, action, body)
}

const startSandbox = (state: SimState, labels: Readonly<Record<string, string>>, name: unknown) => {
  const sandbox: SimSandbox = {
    id: idFor(state.nextId),
    ...(Predicate.isString(name) ? { name } : {}),
    state: "init",
    labels,
    upcoming: state.startPath
  }

  const next = {
    ...state,
    nextId: state.nextId + 1,
    startsLeft: state.startsLeft - 1,
    sandboxes: [...state.sandboxes, sandbox]
  }

  return [next, sandbox] as const
}

const noMachine: Reply = json(503, errorBody(503, "no_ready_machine", "no machine is ready"))

const stillCreating: Reply = json(
  409,
  errorBody(409, "idempotency_in_progress", "A fork for this Idempotency-Key is still being created. Retry shortly.")
)

const start = (state: SimState, body: unknown, name: unknown, type: string): readonly [SimState, Reply] => {
  if (state.stillCreating > 0) return [{ ...state, stillCreating: state.stillCreating - 1 }, stillCreating]

  if (state.startsLeft <= 0) return [state, noMachine]
  const [next, sandbox] = startSandbox(state, labelsOf(body), name)

  return [next, json(202, { ok: true, type, status: "provisioning", ttlSeconds: 3600, sandbox: wire(sandbox) })]
}

const collection = (state: SimState, method: string, url: URL, body: unknown): readonly [SimState, Reply] => {
  if (method === "POST") return start(state, body, field(body, "name"), "sandbox.created")

  const matching = state.sandboxes.filter(matchesLabels(url.searchParams.getAll("label")))
  const offset = Number(url.searchParams.get("cursor") ?? "0")
  const page = matching.slice(offset, offset + state.pageSize)
  const hasMore = offset + state.pageSize < matching.length

  return [
    state,
    json(200, {
      ok: true,
      type: "sandbox.list",
      sandboxes: page.map(wire),
      pageInfo: { nextCursor: hasMore ? String(offset + state.pageSize) : null, hasMore, limit: state.pageSize }
    })
  ]
}

const replace = (state: SimState, sandbox: SimSandbox): SimState => ({
  ...state,
  sandboxes: state.sandboxes.map((existing) => (existing.id === sandbox.id ? sandbox : existing))
})

const member = (
  state: SimState,
  found: SimSandbox,
  action: string | undefined,
  body: unknown
): readonly [SimState, Reply] => {
  if (action === undefined) {
    const advanced = advance(found)

    return [replace(state, advanced), json(200, { ok: true, type: "sandbox.info", sandbox: wire(advanced) })]
  }

  if (action === "stop") {
    const stopping = { ...found, state: "archiving" as const, upcoming: ["archived" as const] }

    return [replace(state, stopping), json(202, { ok: true, type: "sandbox.stopping", sandbox: wire(stopping) })]
  }

  if (action === "resume") {
    const resuming = { ...found, state: "provisioning" as const, upcoming: state.startPath }

    return [replace(state, resuming), json(202, { ok: true, type: "sandbox.resuming", sandbox: wire(resuming) })]
  }

  if (action === "fork") return start(state, body, undefined, "sandbox.forking")

  if (action === "commands")
    return [state, json(200, { type: "command.finished", success: true, ...state.commandResult })]

  if (action === "sshkey") {
    return [
      state,
      json(200, {
        ok: true,
        type: "ssh_key.configured",
        success: true,
        sshUser: "user",
        hostKey: "ssh-ed25519 HOSTKEY",
        ...state.sshKey
      })
    ]
  }

  return [state, json(404, errorBody(404, "not_found", "no route"))]
}

const headerRecord = (request: HttpClientRequest.HttpClientRequest): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(request.headers).filter((entry): entry is [string, string] => Predicate.isString(entry[1]))
  )

const respond = (request: HttpClientRequest.HttpClientRequest, reply: Reply) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(reply.raw ?? JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json" }
    })
  )

export const simulatedClient = Effect.gen(function* () {
  const sim = yield* BoatSim

  return HttpClient.make(
    Effect.fnUntraced(function* (request, url) {
      const recorded: Recorded = {
        method: request.method,
        path: url.pathname,
        query: url.search,
        headers: headerRecord(request),
        body: bodyOf(request)
      }

      const state = yield* Ref.updateAndGet(sim, (current) => ({
        ...current,
        requests: [...current.requests, recorded]
      }))

      if (!state.reachable)
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description: "connection refused" })
        })

      if (Option.isSome(state.rawFailure)) {
        const failure = state.rawFailure.value

        return respond(request, { status: failure.status, body: null, raw: failure.text })
      }

      const [next, reply] = route(state, request, url)
      yield* Ref.set(sim, next)

      return respond(request, reply)
    })
  )
})

export const simulatedBoat = Layer.mergeAll(
  Layer.effect(HttpClient.HttpClient, simulatedClient),
  Layer.succeed(BoatConfig, BoatConfig.of({ apiKey: Redacted.make("sim-key"), baseUrl: "https://boat.test/api/v1" }))
).pipe(Layer.provideMerge(BoatSim.layer))
