import { Array, Effect, FileSystem, Path, Schema } from "effect"
import type * as PlatformError from "effect/PlatformError"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export class CertificateError extends Schema.TaggedError<CertificateError, { readonly brand: unique symbol }>()(
  "CertificateError",
  { step: Schema.String, cause: Schema.Defect() }
) {
  override get message() {
    return `could not ${this.step} the ward's certificates`
  }
}

export type Authority = { readonly cert: string; readonly key: string; readonly certPath: string }

export type Leaf = { readonly cert: string; readonly key: string }

const failed = (step: string) => (cause: PlatformError.PlatformError) => new CertificateError({ step, cause })

const openssl = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("openssl", args))

  if (code !== ChildProcessSpawner.ExitCode(0))
    return yield* new CertificateError({ step: `run openssl ${args[0]}`, cause: `exit ${code}` })
})

const curve = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"]

export const authority = Effect.fn("Certificates.authority")(
  function* (directory: string) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const certPath = path.join(directory, "ca.crt")
    const keyPath = path.join(directory, "ca.key")
    const exists = yield* fs.exists(certPath)

    yield* fs.makeDirectory(directory, { recursive: true })
    yield* exists
      ? Effect.void
      : openssl([
          "req",
          "-x509",
          ...curve,
          "-keyout",
          keyPath,
          "-out",
          certPath,
          "-days",
          "365",
          "-subj",
          "/CN=tether ward"
        ])

    return { cert: yield* fs.readFileString(certPath), key: yield* fs.readFileString(keyPath), certPath }
  },
  Effect.catchTag("PlatformError", (cause) => Effect.fail(failed("create")(cause)))
)

export const leaf = Effect.fn("Certificates.leaf")(
  function* (directory: string, name: string, hosts: ReadonlyArray<string>) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = (suffix: string) => path.join(directory, `${name}.${suffix}`)

    const names = Array.join(
      Array.map(hosts, (host) => `DNS:${host}`),
      ","
    )

    yield* fs.writeFileString(
      file("ext"),
      `subjectAltName=${names}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`
    )
    yield* openssl(["req", ...curve, "-keyout", file("key"), "-out", file("csr"), "-subj", `/CN=${name}`])
    yield* openssl([
      "x509",
      "-req",
      "-in",
      file("csr"),
      "-CA",
      path.join(directory, "ca.crt"),
      "-CAkey",
      path.join(directory, "ca.key"),
      "-CAcreateserial",
      "-out",
      file("crt"),
      "-days",
      "30",
      "-extfile",
      file("ext")
    ])

    return { cert: yield* fs.readFileString(file("crt")), key: yield* fs.readFileString(file("key")) }
  },
  Effect.catchTag("PlatformError", (cause) => Effect.fail(failed("issue")(cause)))
)
