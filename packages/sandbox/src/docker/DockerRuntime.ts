import { Array, Effect, Layer, Option, Record, Schema, Stream, String } from "effect"
import type * as PlatformError from "effect/PlatformError"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Token } from "@tether/ward"
import { type ExecResult, Runtime, SandboxError, type SandboxName } from "../Runtime.ts"
import type { Spec } from "../Spec.ts"

const encoder = new TextEncoder()

const installs = (spec: Spec): ReadonlyArray<string> =>
  Array.isReadonlyArrayNonEmpty(spec.packages)
    ? [
        `RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${Array.join(spec.packages, " ")} && rm -rf /var/lib/apt/lists/*`
      ]
    : []

const copies = (spec: Spec): ReadonlyArray<string> =>
  Array.map(Record.toEntries(spec.files), ([path, content]) => `COPY <<"TETHER_FILE" ${path}\n${content}\nTETHER_FILE`)

const envs = (spec: Spec): ReadonlyArray<string> =>
  Array.map(Record.toEntries(spec.env), ([name, value]) => `ENV ${name}=${JSON.stringify(value)}`)

export const dockerfile = (spec: Spec): string =>
  Array.join(
    [
      "# syntax=docker/dockerfile:1",
      `FROM ${spec.from}`,
      ...installs(spec),
      ...copies(spec),
      ...Array.map(spec.setup, (command) => `RUN ${command}`),
      ...envs(spec),
      "WORKDIR /work",
      'CMD ["sleep", "infinity"]'
    ],
    "\n"
  )

const proxyEnv = (proxy: string): ReadonlyArray<string> =>
  Array.flatMap(["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"], (name) => ["-e", `${name}=${proxy}`])

const inspectFormat =
  '{{index .Config.Labels "tether.image"}}|{{index .Config.Labels "tether.token"}}|{{.State.Running}}'

const Inspected = Schema.Tuple([Schema.String, Token, Schema.Literals(["true", "false"])])

const parseFound = (line: string) =>
  Option.map(
    Schema.decodeUnknownOption(Inspected)(String.split("|")(String.trim(line))),
    ([image, token, running]) => ({
      image,
      token,
      running: running === "true"
    })
  )

const collect = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  Stream.mkString(Stream.decodeText(stream))

const succeed = Effect.fnUntraced(function* (action: string, result: ExecResult) {
  if (result.exitCode !== 0) return yield* new SandboxError({ action, detail: String.trim(result.stderr) })
})

const attachWith = (binary: string) => (name: SandboxName, command: ReadonlyArray<string>) => [
  binary,
  "exec",
  "-i",
  name,
  ...command
]

export const makeDockerRuntime = (binary: string) =>
  Layer.effect(
    Runtime,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

      const docker = Effect.fnUntraced(
        function* (args: ReadonlyArray<string>, stdin: Option.Option<string>) {
          const handle = yield* spawner.spawn(
            ChildProcess.make(
              binary,
              args,
              Option.match(stdin, {
                onNone: () => ({}),
                onSome: (text) => ({ stdin: Stream.make(encoder.encode(text)) })
              })
            )
          )
          const [stdout, stderr] = yield* Effect.all([collect(handle.stdout), collect(handle.stderr)], {
            concurrency: 2
          })
          const exitCode = yield* handle.exitCode

          return { exitCode: Number(exitCode), stdout, stderr }
        },
        Effect.scoped,
        (effect, args) =>
          Effect.mapError(
            effect,
            (cause) => new SandboxError({ action: `run docker ${args[0]}`, detail: cause.message })
          )
      )

      const image = Effect.fn("DockerRuntime.image")(function* (spec: Spec, tag: string) {
        const found = yield* docker(["image", "inspect", tag], Option.none())
        if (found.exitCode === 0) return { built: false }

        const built = yield* docker(["build", "-t", tag, "-"], Option.some(dockerfile(spec)))
        yield* succeed(`build image ${tag}`, built)

        return { built: true }
      })

      const find = Effect.fn("DockerRuntime.find")(function* (name: SandboxName) {
        const result = yield* docker(["inspect", "-f", inspectFormat, name], Option.none())

        return result.exitCode === 0 ? parseFound(result.stdout) : Option.none()
      })

      const start = Effect.fn("DockerRuntime.start")(function* (box: {
        readonly name: SandboxName
        readonly image: string
        readonly token: Token
        readonly proxy: string
      }) {
        yield* docker(["rm", "-f", box.name], Option.none())
        const result = yield* docker(
          [
            "run",
            "-d",
            "--name",
            box.name,
            "--label",
            "tether.box=1",
            "--label",
            `tether.image=${box.image}`,
            "--label",
            `tether.token=${box.token}`,
            "--add-host",
            "host.docker.internal:host-gateway",
            ...proxyEnv(box.proxy),
            "-e",
            "NO_PROXY=localhost,127.0.0.1",
            box.image
          ],
          Option.none()
        )

        yield* succeed(`start box ${box.name}`, result)
      })

      const resume = Effect.fn("DockerRuntime.resume")(function* (name: SandboxName) {
        yield* succeed(`resume box ${name}`, yield* docker(["start", name], Option.none()))
      })

      const exec = Effect.fn("DockerRuntime.exec")(function* (name: SandboxName, command: string) {
        return yield* docker(["exec", name, "bash", "-c", command], Option.none())
      })

      const remove = Effect.fn("DockerRuntime.remove")(function* (name: SandboxName) {
        yield* docker(["rm", "-f", name], Option.none())
      })

      const upload = Effect.fn("DockerRuntime.upload")(function* (name: SandboxName, from: string, to: string) {
        yield* succeed(`copy ${from} into ${name}`, yield* docker(["cp", from, `${name}:${to}`], Option.none()))
      })

      const rename = Effect.fn("DockerRuntime.rename")(function* (from: SandboxName, to: SandboxName) {
        yield* succeed(`rename ${from} to ${to}`, yield* docker(["rename", from, to], Option.none()))
      })

      return Runtime.of({ image, find, start, resume, exec, remove, upload, attach: attachWith(binary), rename })
    })
  )

export const DockerRuntime = makeDockerRuntime("docker")
