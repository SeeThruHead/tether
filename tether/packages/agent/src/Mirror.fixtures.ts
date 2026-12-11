import { S3Client, type ServiceOutputTypes } from "@aws-sdk/client-s3"
import { sdkStreamMixin } from "@smithy/util-stream"
import { Array, MutableRef, Predicate, Record, String } from "effect"

export type Stored = Readonly<Record<string, Uint8Array>>

export type FakeS3Options = { readonly broken?: ReadonlyArray<string>; readonly bodiless?: boolean }

const keyOf = (input: unknown): string =>
  Predicate.hasProperty(input, "Key") && Predicate.isString(input.Key) ? input.Key : ""

const prefixOf = (input: unknown): string =>
  Predicate.hasProperty(input, "Prefix") && Predicate.isString(input.Prefix) ? input.Prefix : ""

const bodyOf = (input: unknown): Uint8Array =>
  Predicate.hasProperty(input, "Body") && input.Body instanceof Uint8Array ? input.Body : new Uint8Array()

const listing = (objects: Stored, input: unknown): ServiceOutputTypes => {
  const keys = Array.filter(Record.keys(objects), (key) => String.startsWith(prefixOf(input))(key))

  if (!Array.isReadonlyArrayNonEmpty(keys)) return { $metadata: {} }

  return { $metadata: {}, Contents: [...Array.map(keys, (Key) => ({ Key })), {}] }
}

const fetched = (objects: Stored, input: unknown, options: FakeS3Options): ServiceOutputTypes => {
  if (options.bodiless === true) return { $metadata: {} }
  const bytes = objects[keyOf(input)] ?? new Uint8Array()

  return { $metadata: {}, Body: sdkStreamMixin(new Blob([bytes])) }
}

const refusal = (command: string): unknown =>
  command === "DeleteObjectCommand" ? "gone" : new Error(`${command} refused`)

export const fakeS3 = (options: FakeS3Options = {}) => {
  const objects = MutableRef.make<Stored>({})
  const client = new S3Client({ region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } })

  const answer = (command: string, input: unknown): ServiceOutputTypes => {
    if (command === "PutObjectCommand") MutableRef.update(objects, Record.set(keyOf(input), bodyOf(input)))

    if (command === "DeleteObjectCommand") MutableRef.update(objects, Record.remove(keyOf(input)))

    if (command === "ListObjectsV2Command") return listing(MutableRef.get(objects), input)

    if (command === "GetObjectCommand") return fetched(MutableRef.get(objects), input, options)

    return { $metadata: {} }
  }

  client.middlewareStack.add(
    (_next, context) => (args: { readonly input: unknown }) => {
      const command = context.commandName ?? ""

      if (Array.contains(options.broken ?? [], command)) return Promise.reject(refusal(command))

      return Promise.resolve({ output: answer(command, args.input), response: {} })
    },
    { step: "initialize", name: "fakeS3" }
  )

  return { client, objects }
}
