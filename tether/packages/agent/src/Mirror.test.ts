import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, MutableRef, Option, Record, Redacted } from "effect"
import { type FakeS3Options, fakeS3 } from "./Mirror.fixtures.ts"
import { Mirror, S3Sdk, type S3Config, folderIn, nameIn } from "./Mirror.ts"

const config: S3Config = {
  bucket: "tether-state",
  prefix: "agent/",
  region: "us-east-1",
  endpoint: Option.none(),
  credentials: Option.none()
}

const text = new TextEncoder()

const withMirror = Effect.fnUntraced(function* <A, E>(
  body: (
    mirror: Mirror["Service"],
    fs: FileSystem.FileSystem,
    root: string,
    fake: ReturnType<typeof fakeS3>
  ) => Effect.Effect<A, E>,
  options: FakeS3Options = {}
) {
  const fake = fakeS3(options)
  const fs = yield* FileSystem.FileSystem
  const root = yield* fs.makeTempDirectoryScoped()

  const mirror = yield* Effect.provide(
    Mirror,
    Mirror.s3With(config).pipe(Layer.provide(Layer.succeed(S3Sdk, S3Sdk.of({ client: fake.client }))))
  )

  return yield* body(mirror, fs, root, fake)
}, Effect.scoped)

const stored = (fake: ReturnType<typeof fakeS3>) => Record.keys(MutableRef.get(fake.objects)).toSorted()

describe("Mirror", () => {
  it.effect("saves a conversation's files to S3 and drops the ones it no longer has, skipping folders", () =>
    withMirror(
      Effect.fnUntraced(function* (mirror, fs, root, fake) {
        const directory = `${root}/run-1`
        yield* fs.makeDirectory(`${directory}/nested`, { recursive: true })
        yield* fs.writeFile(`${directory}/main.jsonl`, text.encode('{"a":1}\n'))
        yield* fs.writeFile(`${directory}/doc-1.jsonl`, text.encode("{}\n"))
        yield* mirror.save(directory, "run-1")
        const first = stored(fake)
        yield* fs.remove(`${directory}/doc-1.jsonl`)
        yield* mirror.save(directory, "run-1")
        yield* mirror.save(`${root}/never`, "never")

        expect(first).toEqual(["agent/run-1/doc-1.jsonl", "agent/run-1/main.jsonl"])
        expect(stored(fake)).toEqual(["agent/run-1/main.jsonl"])
      })
    ).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("restores a conversation on a machine that has never seen it, and leaves one it has alone", () =>
    withMirror(
      Effect.fnUntraced(function* (mirror, fs, root) {
        yield* fs.makeDirectory(`${root}/before`)
        yield* fs.writeFile(`${root}/before/main.jsonl`, text.encode("turn one\n"))
        yield* mirror.save(`${root}/before`, "run-2")
        yield* mirror.restore(`${root}/after`, "run-2")
        const restored = yield* fs.readFileString(`${root}/after/main.jsonl`)
        yield* fs.writeFile(`${root}/after/main.jsonl`, text.encode("turn two\n"))
        yield* mirror.restore(`${root}/after`, "run-2")
        yield* mirror.restore(`${root}/empty`, "nothing-stored")

        const kept = yield* fs.readFileString(`${root}/after/main.jsonl`)
        const empty = yield* fs.exists(`${root}/empty`)

        expect(restored).toBe("turn one\n")
        expect(kept).toBe("turn two\n")
        expect(empty).toBe(false)
      })
    ).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("writes an empty file for an object with no body", () =>
    withMirror(
      Effect.fnUntraced(function* (mirror, fs, root, fake) {
        MutableRef.set(fake.objects, { "agent/run-3/main.jsonl": text.encode("x") })
        yield* mirror.restore(`${root}/run-3`, "run-3")
        const restored = yield* fs.readFileString(`${root}/run-3/main.jsonl`)

        expect(restored).toBe("")
      }),
      { bodiless: true }
    ).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("says which S3 call failed and why, also when the failure is not an Error", () =>
    Effect.gen(function* () {
      const listing = yield* withMirror(
        Effect.fnUntraced(function* (mirror, _fs, root) {
          return yield* Effect.flip(mirror.restore(`${root}/x`, "x"))
        }),
        { broken: ["ListObjectsV2Command"] }
      )

      const deleting = yield* withMirror(
        Effect.fnUntraced(function* (mirror, fs, root, fake) {
          MutableRef.set(fake.objects, { "agent/x/old.jsonl": text.encode("") })
          yield* fs.makeDirectory(`${root}/x`)

          return yield* Effect.flip(mirror.save(`${root}/x`, "x"))
        }),
        { broken: ["DeleteObjectCommand"] }
      )

      const local = yield* withMirror(
        Effect.fnUntraced(function* (mirror, fs, root) {
          yield* fs.writeFile(`${root}/file`, text.encode(""))

          return yield* Effect.flip(mirror.save(`${root}/file`, "x"))
        })
      )

      expect(listing.message).toBe("could not list agent/x/ in tether-state: ListObjectsV2Command refused")
      expect(deleting.message).toBe("could not remove old.jsonl: it failed without saying why")
      expect(local.message).toContain("could not list /")
    }).pipe(Effect.provide(BunServices.layer))
  )

  it.effect("does nothing without a bucket, and builds an S3 client for AWS or a local endpoint", () =>
    Effect.gen(function* () {
      const none = yield* Effect.provide(Mirror, Mirror.none)
      yield* none.restore("/nowhere", "x")
      yield* none.save("/nowhere", "x")
      const aws = yield* Effect.provide(S3Sdk, S3Sdk.layer(config))

      const local = yield* Effect.provide(
        S3Sdk,
        S3Sdk.layer({
          ...config,
          endpoint: Option.some("http://127.0.0.1:4566"),
          credentials: Option.some({ accessKeyId: "test", secretAccessKey: Redacted.make("test") })
        })
      )

      const built = yield* Effect.provide(Mirror, Mirror.s3(config).pipe(Layer.provide(BunServices.layer)))

      const region = yield* Effect.promise(() => aws.client.config.region())

      expect(region).toBe("us-east-1")
      expect(local.client.config.forcePathStyle).toBe(true)
      expect(typeof built.save).toBe("function")
      expect(folderIn("agent/")("run-1")).toBe("agent/run-1/")
      expect(nameIn("agent/run-1/")("agent/run-1/main.jsonl")).toBe("main.jsonl")
    })
  )
})
