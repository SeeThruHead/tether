import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3"
import { Array, Context, Effect, FileSystem, Layer, Option, Predicate, Redacted, Schema, String } from "effect"

export class MirrorError extends Schema.TaggedError<MirrorError, { readonly brand: unique symbol }>()("MirrorError", {
  action: Schema.String,
  detail: Schema.String
}) {
  override get message() {
    return `could not ${this.action}: ${this.detail}`
  }
}

export type S3Config = {
  readonly bucket: string
  readonly prefix: string
  readonly region: string
  readonly endpoint: Option.Option<string>
  readonly credentials: Option.Option<{ readonly accessKeyId: string; readonly secretAccessKey: Redacted.Redacted }>
}

const messageOf = (thrown: Option.Option<Error>): string =>
  Option.match(thrown, { onNone: () => "it failed without saying why", onSome: (error) => error.message })

const call = <A>(action: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new MirrorError({ action, detail: messageOf(Option.liftPredicate(cause, Predicate.isError)) })
  })

const local = <A, E extends Error>(action: string, effect: Effect.Effect<A, E>) =>
  Effect.mapError(effect, (cause) => new MirrorError({ action, detail: cause.message }))

export const nameIn = (prefix: string) => (key: string) => String.slice(prefix.length)(key)

export const folderIn = (prefix: string) => (conversation: string) => `${prefix}${conversation}/`

export class S3Sdk extends Context.Service<S3Sdk, { readonly client: S3Client }>()("tether/agent/S3Sdk") {
  static readonly layer = (config: S3Config) =>
    Layer.sync(S3Sdk, () =>
      S3Sdk.of({
        client: new S3Client({
          region: config.region,
          forcePathStyle: Option.isSome(config.endpoint),
          ...Option.match(config.endpoint, { onNone: () => ({}), onSome: (endpoint) => ({ endpoint }) }),
          ...Option.match(config.credentials, {
            onNone: () => ({}),
            onSome: (keys) => ({
              credentials: { accessKeyId: keys.accessKeyId, secretAccessKey: Redacted.value(keys.secretAccessKey) }
            })
          })
        })
      })
    )
}

export class Mirror extends Context.Service<
  Mirror,
  {
    restore(directory: string, conversation: string): Effect.Effect<void, MirrorError>
    save(directory: string, conversation: string): Effect.Effect<void, MirrorError>
  }
>()("tether/agent/Mirror") {
  static readonly none = Layer.succeed(Mirror, Mirror.of({ restore: () => Effect.void, save: () => Effect.void }))

  static readonly s3With = (config: S3Config) =>
    Layer.effect(
      Mirror,
      Effect.gen(function* () {
        const { client } = yield* S3Sdk
        const fs = yield* FileSystem.FileSystem
        const folder = folderIn(config.prefix)

        const remote = (conversation: string) =>
          call(`list ${folder(conversation)} in ${config.bucket}`, (signal) =>
            client.send(new ListObjectsV2Command({ Bucket: config.bucket, Prefix: folder(conversation) }), {
              abortSignal: signal
            })
          ).pipe(
            Effect.map((listed) =>
              Array.map(
                Array.getSomes(Array.map(listed.Contents ?? [], (object) => Option.fromNullishOr(object.Key))),
                nameIn(folder(conversation))
              )
            )
          )

        const download = Effect.fnUntraced(function* (directory: string, conversation: string, name: string) {
          const object = yield* call(`fetch ${name}`, (signal) =>
            client.send(new GetObjectCommand({ Bucket: config.bucket, Key: `${folder(conversation)}${name}` }), {
              abortSignal: signal
            })
          )

          const bytes = yield* call(
            `read ${name}`,
            () => object.Body?.transformToByteArray() ?? Promise.resolve(new Uint8Array())
          )

          yield* local(`write ${name}`, fs.writeFile(`${directory}/${name}`, bytes))
        })

        const upload = Effect.fnUntraced(function* (directory: string, conversation: string, name: string) {
          const bytes = yield* local(`read ${name}`, fs.readFile(`${directory}/${name}`))
          yield* call(`store ${name}`, (signal) =>
            client.send(
              new PutObjectCommand({ Bucket: config.bucket, Key: `${folder(conversation)}${name}`, Body: bytes }),
              { abortSignal: signal }
            )
          )
        })

        const forget = (conversation: string, name: string) =>
          call(`remove ${name}`, (signal) =>
            client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: `${folder(conversation)}${name}` }), {
              abortSignal: signal
            })
          )

        const files = Effect.fnUntraced(function* (directory: string) {
          const names = yield* local(`list ${directory}`, fs.readDirectory(directory))

          const kinds = yield* Effect.forEach(names, (name) =>
            local(
              `look at ${name}`,
              Effect.map(fs.stat(`${directory}/${name}`), (info): readonly [string, string] => [name, info.type])
            )
          )

          return Array.map(
            Array.filter(kinds, ([, type]) => type === "File"),
            ([name]) => name
          )
        })

        const restore = Effect.fn("Mirror.restore")(function* (directory: string, conversation: string) {
          const here = yield* local(`look for ${directory}`, fs.exists(directory))

          if (here) return
          const names = yield* remote(conversation)

          if (!Array.isReadonlyArrayNonEmpty(names)) return
          yield* local(`make ${directory}`, fs.makeDirectory(directory, { recursive: true }))
          yield* Effect.forEach(names, (name) => download(directory, conversation, name), { discard: true })
        })

        const save = Effect.fn("Mirror.save")(function* (directory: string, conversation: string) {
          const here = yield* local(`look for ${directory}`, fs.exists(directory))

          if (!here) return
          const names = yield* files(directory)
          const stored = yield* remote(conversation)
          yield* Effect.forEach(names, (name) => upload(directory, conversation, name), { discard: true })
          yield* Effect.forEach(Array.difference(stored, names), (name) => forget(conversation, name), {
            discard: true
          })
        })

        return Mirror.of({ restore, save })
      })
    )

  static readonly s3 = (config: S3Config) => Mirror.s3With(config).pipe(Layer.provide(S3Sdk.layer(config)))
}
