import { Schema } from "effect"
import * as Endpoint from "./Endpoint.ts"
import * as Spec from "./Spec.ts"

export class ProvisionerError extends Schema.TaggedError<ProvisionerError, { readonly brand: unique symbol }>()(
  "ProvisionerError",
  { action: Schema.String, detail: Schema.String }
) {
  override get message() {
    return `could not ${this.action}: ${this.detail}`
  }
}

export const BoxName = Schema.NonEmptyString.pipe(Schema.brand("BoxName"))

export type BoxName = typeof BoxName.Type

export const Size = Schema.Struct({ cpus: Schema.Finite, memoryGiB: Schema.Finite })

export type Size = typeof Size.Type

export const Proxy = Schema.Struct({
  host: Schema.String,
  port: Schema.Int,
  authority: Schema.String
})

export type Proxy = typeof Proxy.Type

export const SecretFile = Schema.Struct({ path: Schema.String, value: Schema.RedactedFromValue(Schema.String) })

export type SecretFile = typeof SecretFile.Type

export const Claimed = Schema.Struct({
  name: BoxName,
  image: Schema.String,
  token: Schema.String,
  reused: Schema.Struct({ image: Schema.Boolean, box: Schema.Boolean })
})

export type Claimed = typeof Claimed.Type

export const Found = Schema.Struct({
  name: BoxName,
  image: Schema.String,
  token: Schema.String,
  running: Schema.Boolean
})

export type Found = typeof Found.Type

export const ExecResult = Schema.Struct({ exitCode: Schema.Finite, stdout: Schema.String, stderr: Schema.String })

export type ExecResult = typeof ExecResult.Type

const named = Schema.Struct({ name: BoxName })

export const ClaimRequest = Schema.Struct({
  name: BoxName,
  spec: Spec.schema,
  proxy: Proxy,
  size: Schema.NullOr(Size),
  secrets: Schema.Array(SecretFile),
  readOnly: Schema.Array(Schema.String),
  fresh: Schema.Boolean
})

export type ClaimRequest = typeof ClaimRequest.Type

export const claim = Endpoint.call("claim", {
  description:
    "Get a box running from a spec: build or reuse the image named by the spec's hash, start the box or reattach the one with this name, point its traffic at the proxy and trust the proxy's certificate authority. Returns the box's proxy token for the proxy to admit.",
  payload: ClaimRequest,
  success: Claimed,
  error: ProvisionerError
})

export const find = Endpoint.call("find", {
  description: "The box with this name, its image and token and whether it is running, or null when there is none.",
  payload: named,
  success: Schema.NullOr(Found),
  error: ProvisionerError
})

export const exec = Endpoint.call("exec", {
  description: "Run a shell command in a box and return its exit code and output.",
  payload: Schema.Struct({ name: BoxName, command: Schema.String }),
  success: ExecResult,
  error: ProvisionerError
})

export const upload = Endpoint.call("upload", {
  description: "Write a file into a box, executable when asked, as for a daemon to run there.",
  payload: Schema.Struct({
    name: BoxName,
    path: Schema.String,
    content: Schema.Uint8ArrayFromBase64,
    executable: Schema.Boolean
  }),
  success: Schema.Void,
  error: ProvisionerError
})

export const download = Endpoint.call("download", {
  description:
    "Read a file out of a box, as for a conversation an agent kept there; null when the box has no file there.",
  payload: Schema.Struct({ name: BoxName, path: Schema.String }),
  success: Schema.NullOr(Schema.Uint8ArrayFromBase64),
  error: ProvisionerError
})

export const resume = Endpoint.call("resume", {
  description: "Start a stopped box again, keeping its disk.",
  payload: named,
  success: Schema.Void,
  error: ProvisionerError
})

export const seal = Endpoint.call("seal", {
  description: "Take a box off every network, the proxy included.",
  payload: named,
  success: Schema.Void,
  error: ProvisionerError
})

export const unseal = Endpoint.call("unseal", {
  description: "Put a sealed box back behind its proxy.",
  payload: named,
  success: Schema.Void,
  error: ProvisionerError
})

export const rename = Endpoint.call("rename", {
  description: "Give a box another name, as when a run takes a box from the warm pool.",
  payload: Schema.Struct({ from: BoxName, to: BoxName }),
  success: Schema.Void,
  error: ProvisionerError
})

export const release = Endpoint.call("release", {
  description: "Remove a box and its disk.",
  payload: named,
  success: Schema.Void,
  error: ProvisionerError
})

export const attach = Endpoint.call("attach", {
  description:
    "The argv that runs a command in a box with its stdio connected, on the provisioner's host. From anywhere else, connect to the provisioner's attach socket instead (Bridge.relay).",
  payload: Schema.Struct({ name: BoxName, command: Schema.Array(Schema.String) }),
  success: Schema.Array(Schema.String),
  error: ProvisionerError
})

export const Boxes = Endpoint.group(claim, find, exec, upload, download, resume, seal, unseal, rename, release, attach)

export const BoxTools = Endpoint.toolkit(
  claim,
  find,
  exec,
  upload,
  download,
  resume,
  seal,
  unseal,
  rename,
  release,
  attach
)
