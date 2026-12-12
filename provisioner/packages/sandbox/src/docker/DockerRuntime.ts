import { Array, DateTime, Effect, Layer, Option, Record, Schema, Semaphore, Stream, String } from "effect"
import { Base64 } from "effect/encoding"
import type * as PlatformError from "effect/PlatformError"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Token } from "@tether/ward"
import { type ExecResult, Runtime, SandboxError, type SandboxName } from "../Runtime.ts"
import { bypassEnv, quote } from "../Shell.ts"
import type { Spec } from "../Spec.ts"
import { freeSubnet, networkFormat, orphans, parseNetworks, SubnetRange } from "./BoxNetworks.ts"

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

export const boxProcesses = 2048

const hardened: ReadonlyArray<string> = [
  "--user",
  `${boxUser}:${boxUser}`,
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--read-only",
  "--pids-limit",
  `${boxProcesses}`,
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
  readonly subnets: SubnetRange
  readonly gate: string
  readonly gateImage: string
  readonly ward: { readonly host: string; readonly port: number }
}

export const defaultEgress: Egress = {
  network: "tether-boxes",
  subnets: SubnetRange.make("10.213"),
  gate: "tether-gate",
  gateImage: "alpine/socat:latest",
  ward: { host: "host.docker.internal", port: 7701 }
}

const inspectFormat =
  '{{index .Config.Labels "tether.image"}}|{{index .Config.Labels "tether.token"}}|{{.State.Running}}|{{range $name, $_ := .NetworkSettings.Networks}}{{$name}},{{end}}'

const Inspected = Schema.Tuple([Schema.String, Token, Schema.Literals(["true", "false"]), Schema.String])

export const boxNetwork = (egress: Egress, token: Token) => `${egress.network}-${String.slice(0, 12)(token)}`

const parseFound = (line: string, egress: Egress) =>
  Option.flatMap(
    Schema.decodeUnknownOption(Inspected)(String.split("|")(String.trim(line))),
    ([image, token, running, networks]) =>
      onBoxNetwork(networks, boxNetwork(egress, token))
        ? Option.some({ image, token, running: running === "true" })
        : Option.none()
  )

const onBoxNetwork = (networks: string, network: string) =>
  networks === "" || Array.contains(String.split(",")(networks), network)

const already = (result: ExecResult, words: string) => result.exitCode !== 0 && String.includes(words)(result.stderr)

const lines = (stdout: string) => Array.filter(String.split("\n")(String.trim(stdout)), String.isNonEmpty)

type NetworkAttempt = { readonly network: string; readonly refused: ReadonlyArray<string> }

const otherSubnetsToTry = 3

const anotherSubnetWorthTrying = (created: ExecResult, attempt: NetworkAttempt) =>
  already(created, "overlaps") && attempt.refused.length < otherSubnetsToTry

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

      const boxNetworks = Effect.fn("DockerRuntime.boxNetworks")(function* () {
        const listed = yield* docker(
          ["network", "ls", "--filter", `name=^${egress.network}-`, "--format", "{{.Name}}"],
          Option.none()
        )
        yield* succeed("list the box networks", listed)
        return lines(listed.stdout)
      })

      const connectGate = Effect.fn("DockerRuntime.connectGate")(function* (network: string) {
        const connected = yield* docker(["network", "connect", network, egress.gate], Option.none())
        if (already(connected, "already exists")) return
        yield* succeed(`connect ${egress.gate} to ${network}`, connected)
      })

      const inspectNetworks = Effect.fn("DockerRuntime.inspectNetworks")(function* (names: ReadonlyArray<string>) {
        if (!Array.isReadonlyArrayNonEmpty(names)) return []
        const inspected = yield* docker(["network", "inspect", "-f", networkFormat, ...names], Option.none())
        return parseNetworks(inspected.stdout)
      })

      const takenSubnets = Effect.fn("DockerRuntime.takenSubnets")(function* () {
        const listed = yield* docker(["network", "ls", "-q"], Option.none())
        yield* succeed("list the networks", listed)
        const networks = yield* inspectNetworks(lines(listed.stdout))
        return Array.flatMap(networks, (network) => network.subnets)
      })

      const heldNetworks = Effect.fn("DockerRuntime.heldNetworks")(function* () {
        const listed = yield* docker(
          ["ps", "-a", "--filter", "label=tether.box=1", "--format", '{{.Label "tether.token"}}'],
          Option.none()
        )
        yield* succeed("list the boxes", listed)
        return Array.map(lines(listed.stdout), (token) => boxNetwork(egress, Token.make(token)))
      })

      const removeNetwork = (network: string) =>
        Effect.andThen(
          docker(["network", "disconnect", "-f", network, egress.gate], Option.none()),
          docker(["network", "rm", network], Option.none())
        )

      const sweep = Effect.fn("DockerRuntime.sweep")(function* () {
        const [networks, held, now] = yield* Effect.all([
          Effect.flatMap(boxNetworks(), inspectNetworks),
          heldNetworks(),
          DateTime.now
        ])
        const leftover = orphans({ networks, held, now })
        yield* Effect.forEach(leftover, (network) => removeNetwork(network.name), { discard: true })
      })

      const sweepLeftovers = Effect.catch(sweep(), (error) =>
        Effect.logWarning(`could not remove leftover box networks: ${error.message}`)
      )

      const subnetFor = Effect.fn("DockerRuntime.subnetFor")(function* (attempt: NetworkAttempt) {
        const taken = yield* takenSubnets()
        const free = freeSubnet(egress.subnets, [...taken, ...attempt.refused])
        if (Option.isSome(free)) return free.value
        return yield* new SandboxError({
          action: `create the box network ${attempt.network}`,
          detail: `every subnet in ${egress.subnets}.0.0/16 is taken`
        })
      })

      const createBoxNetwork = Effect.fn("DockerRuntime.createBoxNetwork")(function* (
        attempt: NetworkAttempt
      ): Effect.fn.Return<void, SandboxError> {
        const subnet = yield* subnetFor(attempt)
        const created = yield* docker(
          ["network", "create", "--internal", "--subnet", subnet, attempt.network],
          Option.none()
        )
        if (!anotherSubnetWorthTrying(created, attempt))
          return yield* succeed(`create the box network ${attempt.network}`, created)
        return yield* createBoxNetwork({ network: attempt.network, refused: [...attempt.refused, subnet] })
      })

      const networkCreation = yield* Semaphore.make(1)

      const ensureBoxNetwork = Effect.fn("DockerRuntime.ensureBoxNetwork")(function* (network: string) {
        const found = yield* docker(["network", "inspect", network], Option.none())
        if (found.exitCode !== 0) yield* networkCreation.withPermit(createBoxNetwork({ network, refused: [] }))
        yield* connectGate(network)
      })

      const networkOf = Effect.fn("DockerRuntime.networkOf")(function* (name: SandboxName, action: string) {
        const labelled = yield* docker(
          ["container", "inspect", "-f", '{{index .Config.Labels "tether.token"}}', name],
          Option.none()
        )
        yield* succeed(action, labelled)
        const token = yield* Schema.decodeEffect(Token)(String.trim(labelled.stdout)).pipe(
          Effect.mapError((error) => new SandboxError({ action, detail: error.message }))
        )
        return boxNetwork(egress, token)
      })

      const startGate = Effect.fn("DockerRuntime.startGate")(function* (networks: ReadonlyArray<string>) {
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
        yield* Effect.forEach(networks, connectGate, { discard: true })
      })

      const ensureGate = Effect.fn("DockerRuntime.ensureGate")(function* () {
        const found = yield* docker(
          ["container", "inspect", "-f", '{{index .Config.Labels "tether.gate"}}|{{.State.Running}}', egress.gate],
          Option.none()
        )
        if (found.exitCode === 0 && String.trim(found.stdout) === `${gateLabel(egress)}|true`) return
        const networks = yield* boxNetworks()
        yield* startGate(networks)
      })

      yield* ensureGate()
      yield* sweepLeftovers

      const image = Effect.fn("DockerRuntime.image")(function* (spec: Spec, tag: string) {
        const found = yield* docker(["image", "inspect", tag], Option.none())
        if (found.exitCode === 0) return { built: false }

        const built = yield* classic(["build", "-q", "-t", tag, "-"], Option.some(dockerfile(spec)))
        yield* succeed(`build image ${tag}`, built)

        return { built: true }
      })

      const find = Effect.fn("DockerRuntime.find")(function* (name: SandboxName) {
        const result = yield* docker(["container", "inspect", "-f", inspectFormat, name], Option.none())

        return result.exitCode === 0 ? parseFound(result.stdout, egress) : Option.none()
      })

      const remove = Effect.fn("DockerRuntime.remove")(function* (name: SandboxName) {
        const network = yield* Effect.option(networkOf(name, `find ${name}'s network`))
        yield* docker(["rm", "-f", "-v", name], Option.none())
        yield* Option.match(network, { onNone: () => Effect.void, onSome: removeNetwork })
        yield* sweepLeftovers
      })

      const start = Effect.fn("DockerRuntime.start")(function* (box: {
        readonly name: SandboxName
        readonly image: string
        readonly token: Token
        readonly proxy: string
      }) {
        yield* remove(box.name)
        const network = boxNetwork(egress, box.token)
        yield* ensureBoxNetwork(network)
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
            network,
            ...hardened,
            ...proxyEnv(box.proxy),
            ...Array.flatMap(bypassEnv, (setting) => ["-e", setting]),
            box.image
          ],
          Option.none()
        )

        yield* succeed(`start box ${box.name}`, result).pipe(Effect.tapError(() => removeNetwork(network)))
      })

      const resume = Effect.fn("DockerRuntime.resume")(function* (name: SandboxName) {
        const resumed = yield* docker(["start", name], Option.none())
        yield* succeed(`resume box ${name}`, resumed)
      })

      const exec = Effect.fn("DockerRuntime.exec")(function* (name: SandboxName, command: string) {
        return yield* docker(["exec", name, "bash", "-c", command], Option.none())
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
        const network = yield* networkOf(name, `take ${name} off the network`)
        const result = yield* docker(["network", "disconnect", network, name], Option.none())
        if (already(result, "is not connected")) return
        yield* succeed(`take ${name} off the network`, result)
      })

      const unseal = Effect.fn("DockerRuntime.unseal")(function* (name: SandboxName) {
        const network = yield* networkOf(name, `put ${name} back on the network`)
        const result = yield* docker(["network", "connect", network, name], Option.none())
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
