import { Array, Effect, Layer, Option, Record, Schema, Stream, String } from "effect"
import { Base64 } from "effect/encoding"
import type * as PlatformError from "effect/PlatformError"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Token } from "@tether/ward"
import { type ExecResult, Runtime, SandboxError, type SandboxName } from "../Runtime.ts"
import { quote } from "../Shell.ts"
import type { Spec } from "../Spec.ts"

const encoder = new TextEncoder()

const installs = (spec: Spec): ReadonlyArray<string> =>
  Array.isReadonlyArrayNonEmpty(spec.packages)
    ? [
        `RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${Array.join(spec.packages, " ")} && rm -rf /var/lib/apt/lists/*`
      ]
    : []

const copies = (spec: Spec): ReadonlyArray<string> =>
  Array.map(
    Record.toEntries(spec.files),
    ([path, content]) =>
      `RUN mkdir -p "$(dirname ${quote(path)})" && echo ${Base64.encode(content)} | base64 -d > ${quote(path)}`
  )

const envs = (spec: Spec): ReadonlyArray<string> =>
  Array.map(Record.toEntries(spec.env), ([name, value]) => `ENV ${name}=${JSON.stringify(value)}`)

export const boxUser = 10100

export const boxHome = "/home/box"

const hardened: ReadonlyArray<string> = [
  "--user",
  `${boxUser}:${boxUser}`,
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--read-only",
  "--tmpfs",
  "/tmp:rw,exec,nosuid,nodev,size=1g",
  "--tmpfs",
  `/run/secrets:rw,nosuid,nodev,noexec,mode=0700,uid=${boxUser},gid=${boxUser},size=1m`,
  "-v",
  "/work",
  "-v",
  boxHome,
  "-e",
  `HOME=${boxHome}`
]

export const dockerfile = (spec: Spec): string =>
  Array.join(
    [
      `FROM ${spec.from}`,
      ...installs(spec),
      ...copies(spec),
      ...Array.map(spec.setup, (command) => `RUN ${command}`),
      ...envs(spec),
      `RUN (useradd -u ${boxUser} -U -m -d ${boxHome} -s /bin/sh box || adduser -D -u ${boxUser} -h ${boxHome} box) && install -d -o ${boxUser} -g ${boxUser} /work ${boxHome}`,
      "WORKDIR /work",
      `USER ${boxUser}:${boxUser}`,
      'CMD ["sleep", "infinity"]'
    ],
    "\n"
  )

const proxyEnv = (proxy: string): ReadonlyArray<string> =>
  Array.flatMap(["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"], (name) => ["-e", `${name}=${proxy}`])

export type Egress = {
  readonly network: string
  readonly gate: string
  readonly gateImage: string
  readonly ward: { readonly host: string; readonly port: number }
}

export const defaultEgress: Egress = {
  network: "tether-boxes",
  gate: "tether-gate",
  gateImage: "alpine/socat:latest",
  ward: { host: "host.docker.internal", port: 7701 }
}

const inspectFormat =
  '{{index .Config.Labels "tether.image"}}|{{index .Config.Labels "tether.token"}}|{{.State.Running}}|{{range $name, $_ := .NetworkSettings.Networks}}{{$name}},{{end}}'

const Inspected = Schema.Tuple([Schema.String, Token, Schema.Literals(["true", "false"]), Schema.String])

const parseFound = (line: string, network: string) =>
  Option.flatMap(
    Schema.decodeUnknownOption(Inspected)(String.split("|")(String.trim(line))),
    ([image, token, running, networks]) =>
      onBoxNetwork(networks, network) ? Option.some({ image, token, running: running === "true" }) : Option.none()
  )

const onBoxNetwork = (networks: string, network: string) =>
  networks === "" || Array.contains(String.split(",")(networks), network)

const already = (result: ExecResult, words: string) => result.exitCode !== 0 && String.includes(words)(result.stderr)

const gateTarget = (egress: Egress) => `${egress.ward.host}:${egress.ward.port}`

const gateLabel = (egress: Egress) => `${gateTarget(egress)} as nobody`

const collect = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  Stream.mkString(Stream.decodeText(stream))

const attachWith = (binary: string) => (name: SandboxName, command: ReadonlyArray<string>) =>
  Effect.succeed([binary, "exec", "-i", name, ...command])

export const cli = Effect.fnUntraced(function* (binary: string, env: Readonly<Record<string, string>> = {}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  return Effect.fnUntraced(
    function* (args: ReadonlyArray<string>, stdin: Option.Option<string>) {
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          binary,
          args,
          Option.match(stdin, {
            onNone: () => ({ env, extendEnv: true }),
            onSome: (text) => ({ env, extendEnv: true, stdin: Stream.make(encoder.encode(text)) })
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
        (cause) => new SandboxError({ action: `run ${binary} ${args[0]}`, detail: cause.message })
      )
  )
})

export const succeed = Effect.fnUntraced(function* (action: string, result: ExecResult) {
  if (result.exitCode !== 0) return yield* new SandboxError({ action, detail: String.trim(result.stderr) })
})

export const dockerCli = cli

export const makeDockerRuntime = (binary: string, egress: Egress = defaultEgress) =>
  Layer.effect(
    Runtime,
    Effect.gen(function* () {
      const docker = yield* cli(binary)
      const classic = yield* cli(binary, { DOCKER_BUILDKIT: "0" })

      const ensureNetwork = Effect.fn("DockerRuntime.ensureNetwork")(function* () {
        const found = yield* docker(["network", "inspect", egress.network], Option.none())
        if (found.exitCode === 0) return
        const created = yield* docker(["network", "create", "--internal", egress.network], Option.none())
        yield* succeed(`create the box network ${egress.network}`, created)
      })

      const startGate = Effect.fn("DockerRuntime.startGate")(function* () {
        yield* docker(["rm", "-f", egress.gate], Option.none())
        const started = yield* docker(
          [
            "run",
            "-d",
            "--name",
            egress.gate,
            "--restart",
            "unless-stopped",
            "--label",
            `tether.gate=${gateLabel(egress)}`,
            "--user",
            "65534:65534",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--read-only",
            "--add-host",
            "host.docker.internal:host-gateway",
            egress.gateImage,
            `TCP-LISTEN:${egress.ward.port},fork,reuseaddr`,
            `TCP:${gateTarget(egress)}`
          ],
          Option.none()
        )
        yield* succeed(`start the ward gate ${egress.gate}`, started)
        const connected = yield* docker(["network", "connect", egress.network, egress.gate], Option.none())
        yield* succeed(`connect ${egress.gate} to ${egress.network}`, connected)
      })

      const ensureGate = Effect.fn("DockerRuntime.ensureGate")(function* () {
        const found = yield* docker(
          ["container", "inspect", "-f", '{{index .Config.Labels "tether.gate"}}|{{.State.Running}}', egress.gate],
          Option.none()
        )
        if (found.exitCode === 0 && String.trim(found.stdout) === `${gateLabel(egress)}|true`) return
        yield* startGate()
      })

      yield* ensureNetwork()
      yield* ensureGate()

      const image = Effect.fn("DockerRuntime.image")(function* (spec: Spec, tag: string) {
        const found = yield* docker(["image", "inspect", tag], Option.none())
        if (found.exitCode === 0) return { built: false }

        const built = yield* classic(["build", "-q", "-t", tag, "-"], Option.some(dockerfile(spec)))
        yield* succeed(`build image ${tag}`, built)

        return { built: true }
      })

      const find = Effect.fn("DockerRuntime.find")(function* (name: SandboxName) {
        const result = yield* docker(["container", "inspect", "-f", inspectFormat, name], Option.none())

        return result.exitCode === 0 ? parseFound(result.stdout, egress.network) : Option.none()
      })

      const start = Effect.fn("DockerRuntime.start")(function* (box: {
        readonly name: SandboxName
        readonly image: string
        readonly token: Token
        readonly proxy: string
      }) {
        yield* docker(["rm", "-f", "-v", box.name], Option.none())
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
            "--network",
            egress.network,
            ...hardened,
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
        const resumed = yield* docker(["start", name], Option.none())
        yield* succeed(`resume box ${name}`, resumed)
      })

      const exec = Effect.fn("DockerRuntime.exec")(function* (name: SandboxName, command: string) {
        return yield* docker(["exec", name, "bash", "-c", command], Option.none())
      })

      const remove = Effect.fn("DockerRuntime.remove")(function* (name: SandboxName) {
        yield* docker(["rm", "-f", "-v", name], Option.none())
      })

      const upload = Effect.fn("DockerRuntime.upload")(function* (name: SandboxName, from: string, to: string) {
        const copied = yield* docker(["cp", from, `${name}:${to}`], Option.none())
        yield* succeed(`copy ${from} into ${name}`, copied)
      })

      const rename = Effect.fn("DockerRuntime.rename")(function* (from: SandboxName, to: SandboxName) {
        const renamed = yield* docker(["rename", from, to], Option.none())
        yield* succeed(`rename ${from} to ${to}`, renamed)
      })

      const seal = Effect.fn("DockerRuntime.seal")(function* (name: SandboxName) {
        const result = yield* docker(["network", "disconnect", egress.network, name], Option.none())
        if (already(result, "is not connected")) return
        yield* succeed(`take ${name} off the network`, result)
      })

      const unseal = Effect.fn("DockerRuntime.unseal")(function* (name: SandboxName) {
        const result = yield* docker(["network", "connect", egress.network, name], Option.none())
        if (already(result, "already exists")) return
        yield* succeed(`put ${name} back on the network`, result)
      })

      return Runtime.of({
        image,
        find,
        start,
        resume,
        exec,
        remove,
        upload,
        attach: attachWith(binary),
        rename,
        seal,
        unseal
      })
    })
  )

export const DockerRuntime = makeDockerRuntime("docker")
