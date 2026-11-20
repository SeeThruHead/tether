import { Context, Duration, Effect, Layer, Predicate, Schedule, String } from "effect"
import { FetchHttpClient } from "effect/http"
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc"
import {
  type BoxName,
  Boxes,
  type ClaimRequest,
  type Claimed,
  type ExecResult,
  type Found,
  ProvisionerError
} from "./Boxes.ts"
import * as Bridge from "./Bridge.ts"

type Call<A> = Effect.Effect<A, ProvisionerError>

const causeOf = (cause: unknown): string => {
  if (!Predicate.hasProperty(cause, "message")) return ""
  if (!Predicate.isString(cause.message)) return ""
  return String.isEmpty(cause.message) ? "" : `: ${cause.message}`
}

const detailOf = (error: RpcClientError.RpcClientError): string =>
  error.reason._tag === "HttpError" ? `HttpError ${error.reason.kind}${causeOf(error.reason.cause)}` : error.message

const unreachable = (error: RpcClientError.RpcClientError) =>
  new ProvisionerError({ action: "reach the provisioner", detail: detailOf(error) })

const reached = <A>(effect: Effect.Effect<A, ProvisionerError | RpcClientError.RpcClientError>): Call<A> =>
  Effect.catchTag(effect, "RpcClientError", (error) => Effect.fail(unreachable(error)))

const notAnswering = (error: ProvisionerError | RpcClientError.RpcClientError): boolean =>
  error._tag === "RpcClientError" && error.reason._tag === "HttpError" && error.reason.kind === "TransportError"

const whileRestarting =
  (patience: Duration.Duration) =>
  <A>(effect: Effect.Effect<A, ProvisionerError | RpcClientError.RpcClientError>): Call<A> =>
    reached(
      Effect.retry(effect, {
        schedule: Schedule.spaced(Duration.seconds(2)).pipe(Schedule.upTo({ duration: patience })),
        while: notAnswering
      })
    )

export class BoxesClient extends Context.Service<
  BoxesClient,
  {
    claim(request: ClaimRequest): Call<Claimed>
    find(name: BoxName): Call<Found | null>
    exec(name: BoxName, command: string): Call<ExecResult>
    upload(name: BoxName, path: string, content: Uint8Array, executable: boolean): Call<void>
    download(name: BoxName, path: string): Call<Uint8Array | null>
    resume(name: BoxName): Call<void>
    seal(name: BoxName): Call<void>
    unseal(name: BoxName): Call<void>
    rename(from: BoxName, to: BoxName): Call<void>
    release(name: BoxName): Call<void>
    attach(name: BoxName, command: ReadonlyArray<string>): Call<ReadonlyArray<string>>
  }
>()("tether/provisioner-client/BoxesClient") {
  static readonly fromClient = (
    client: RpcClient.FromGroup<typeof Boxes, RpcClientError.RpcClientError>,
    patience: Duration.Duration = Duration.zero
  ) => {
    const again = whileRestarting(patience)
    return BoxesClient.of({
      claim: (request) => again(client.claim(request)),
      find: (name) => again(client.find({ name })),
      exec: (name, command) => reached(client.exec({ name, command })),
      upload: (name, path, content, executable) => again(client.upload({ name, path, content, executable })),
      download: (name, path) => again(client.download({ name, path })),
      resume: (name) => again(client.resume({ name })),
      seal: (name) => again(client.seal({ name })),
      unseal: (name) => again(client.unseal({ name })),
      rename: (from, to) => reached(client.rename({ from, to })),
      release: (name) => again(client.release({ name })),
      attach: (name, command) => again(client.attach({ name, command }))
    })
  }

  static readonly remote = (
    client: RpcClient.FromGroup<typeof Boxes, RpcClientError.RpcClientError>,
    url: string,
    patience: Duration.Duration = Duration.zero
  ) =>
    BoxesClient.of({
      ...BoxesClient.fromClient(client, patience),
      attach: (name, command) =>
        Effect.as(whileRestarting(patience)(client.attach({ name, command })), Bridge.argv(url, name, command))
    })

  static readonly layer = (url: string, patience: Duration.Duration = Duration.seconds(90)) =>
    Layer.effect(
      BoxesClient,
      Effect.map(RpcClient.make(Boxes), (client) => BoxesClient.remote(client, url, patience))
    ).pipe(
      Layer.provide(RpcClient.layerProtocolHttp({ url })),
      Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer])
    )
}
