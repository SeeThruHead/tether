import { Context, Effect, Layer } from "effect"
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

const unreachable = (error: RpcClientError.RpcClientError) =>
  new ProvisionerError({ action: "reach the provisioner", detail: error.message })

const reached = <A>(effect: Effect.Effect<A, ProvisionerError | RpcClientError.RpcClientError>): Call<A> =>
  Effect.catchTag(effect, "RpcClientError", (error) => Effect.fail(unreachable(error)))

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
  static readonly fromClient = (client: RpcClient.FromGroup<typeof Boxes, RpcClientError.RpcClientError>) =>
    BoxesClient.of({
      claim: (request) => reached(client.claim(request)),
      find: (name) => reached(client.find({ name })),
      exec: (name, command) => reached(client.exec({ name, command })),
      upload: (name, path, content, executable) => reached(client.upload({ name, path, content, executable })),
      download: (name, path) => reached(client.download({ name, path })),
      resume: (name) => reached(client.resume({ name })),
      seal: (name) => reached(client.seal({ name })),
      unseal: (name) => reached(client.unseal({ name })),
      rename: (from, to) => reached(client.rename({ from, to })),
      release: (name) => reached(client.release({ name })),
      attach: (name, command) => reached(client.attach({ name, command }))
    })

  static readonly remote = (client: RpcClient.FromGroup<typeof Boxes, RpcClientError.RpcClientError>, url: string) =>
    BoxesClient.of({
      ...BoxesClient.fromClient(client),
      attach: (name, command) => Effect.as(reached(client.attach({ name, command })), Bridge.argv(url, name, command))
    })

  static readonly layer = (url: string) =>
    Layer.effect(
      BoxesClient,
      Effect.map(RpcClient.make(Boxes), (client) => BoxesClient.remote(client, url))
    ).pipe(
      Layer.provide(RpcClient.layerProtocolHttp({ url })),
      Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer])
    )
}
