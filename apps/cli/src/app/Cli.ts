import { type Box, BoxId, BoxName, type BoxStatus, Devbox, type Labels } from "@tether/devbox"
import { Cause, Console, Duration, Effect, Layer, Option, Predicate, Schema } from "effect"
import { Argument, CliError, Command, Flag } from "effect/cli"
import { runCommand } from "../features/runs/Runs.ts"
import { Ssh } from "../features/ssh/Ssh.ts"

export const ownerLabel: Labels = { owner: "tether" }

export class Failed extends Schema.TaggedError<Failed, { readonly brand: unique symbol }>()("Failed", {
  detail: Schema.String
}) {
  override get message() {
    return this.detail
  }

  override get [CliError.userMessage]() {
    return this.detail
  }
}

const failed = (error: { readonly message: string }): Failed => new Failed({ detail: error.message })

const statusWords: { readonly [Tag in BoxStatus["_tag"]]: string } = {
  Starting: "starting",
  Ready: "ready",
  Stopping: "stopping",
  Stopped: "stopped",
  Failed: "failed"
}

const statusText = (status: BoxStatus): string =>
  status._tag === "Failed" ? `failed: ${status.reason}` : statusWords[status._tag]

const labelText = (labels: Labels): string =>
  Object.entries(labels)
    .map(([key, value]) => `${key}=${value}`)
    .join(",")

export const describeBox = (box: Box): string =>
  [box.id, box.name, statusText(box.status), labelText(box.labels)].join("  ")

const box = Argument.String("box").pipe(
  Argument.withDescription("Box id, like bx_23456789"),
  Argument.withSchema(BoxId)
)

const labels = Flag.KeyValuePair("label").pipe(
  Flag.withDescription("A label as key=value; repeat for more"),
  Flag.withDefault({})
)

const printBox = (found: Box) => Console.log(describeBox(found))

const create = Command.make(
  "create",
  {
    name: Flag.String("name").pipe(
      Flag.withDescription("A name to find the box by"),
      Flag.withSchema(BoxName),
      Flag.optional
    ),
    size: Flag.Literals("size", ["small", "default", "large", "xlarge"]).pipe(
      Flag.withDescription("Machine size: small is 2 vCPU, default 4, large 8, xlarge 16"),
      Flag.withDefault("default")
    ),
    idle: Flag.Int("idle").pipe(Flag.withDescription("Minutes idle before the box stops itself"), Flag.withDefault(60)),
    labels
  },
  Effect.fn("Cli.create")(function* (input) {
    const devbox = yield* Devbox
    const created = yield* devbox.create({
      size: input.size,
      idleStop: Duration.minutes(input.idle),
      labels: { ...input.labels, ...ownerLabel },
      ...Option.match(input.name, { onNone: () => ({}), onSome: (name) => ({ name }) })
    })

    yield* printBox(created)
  }, Effect.mapError(failed))
).pipe(Command.withDescription("Start a new box and wait until it is ready"))

const list = Command.make(
  "ls",
  {
    labels,
    all: Flag.Boolean("all").pipe(Flag.withDescription("Include boxes tether did not start"), Flag.withDefault(false))
  },
  Effect.fn("Cli.list")(function* (input) {
    const devbox = yield* Devbox
    const found = yield* devbox.list(input.all ? input.labels : { ...input.labels, ...ownerLabel })
    if (found.length === 0) return yield* Console.log("no boxes")

    yield* Effect.forEach(found, printBox, { discard: true })
  }, Effect.mapError(failed))
).pipe(Command.withDescription("List boxes"))

const stop = Command.make(
  "stop",
  { box },
  Effect.fn("Cli.stop")(function* (input) {
    const devbox = yield* Devbox
    yield* Effect.flatMap(devbox.stop(input.box), printBox)
  }, Effect.mapError(failed))
).pipe(Command.withDescription("Snapshot a box and stop paying for it"))

const resume = Command.make(
  "resume",
  { box },
  Effect.fn("Cli.resume")(function* (input) {
    const devbox = yield* Devbox
    yield* Effect.flatMap(devbox.resume(input.box), printBox)
  }, Effect.mapError(failed))
).pipe(Command.withDescription("Start a stopped box from its snapshot"))

const fork = Command.make(
  "fork",
  { box, labels },
  Effect.fn("Cli.fork")(function* (input) {
    const devbox = yield* Devbox
    yield* Effect.flatMap(devbox.fork(input.box, { ...input.labels, ...ownerLabel }), printBox)
  }, Effect.mapError(failed))
).pipe(Command.withDescription("Start a copy of a box from its latest snapshot"))

const exec = Command.make(
  "exec",
  {
    box,
    command: Argument.String("command").pipe(
      Argument.withDescription("The command to run"),
      Argument.variadic({ min: 1 })
    ),
    cwd: Flag.String("cwd").pipe(Flag.withDescription("Directory inside the box's work directory"), Flag.optional),
    timeout: Flag.Int("timeout").pipe(
      Flag.withDescription("Seconds before boat stops the command, up to 600"),
      Flag.withDefault(600)
    )
  },
  Effect.fn("Cli.exec")(function* (input) {
    const devbox = yield* Devbox
    const result = yield* devbox.exec(input.box, {
      command: input.command.join(" "),
      timeout: Duration.seconds(input.timeout),
      ...Option.match(input.cwd, { onNone: () => ({}), onSome: (cwd) => ({ cwd }) })
    })
    if (result.stdout.length > 0) yield* Console.log(result.stdout)
    if (result.stderr.length > 0) yield* Console.error(result.stderr)
    if (result.timedOut) return yield* new Failed({ detail: `the command ran past ${input.timeout} seconds` })
    if (result.exitCode !== 0)
      return yield* new Failed({ detail: `the command exited with ${result.exitCode ?? "a signal"}` })
  }, Effect.mapError(failed))
).pipe(Command.withDescription("Run a command in a box and print its output"))

const ssh = Command.make(
  "ssh",
  {
    box,
    identity: Flag.String("identity").pipe(
      Flag.withAlias("i"),
      Flag.withDescription("Private key to sign in with; its .pub is sent to boat"),
      Flag.optional
    )
  },
  Effect.fn("Cli.ssh")(function* (input) {
    const devbox = yield* Devbox
    const session = yield* Ssh
    const identity = Option.getOrElse(input.identity, () => session.defaultIdentity)
    const key = yield* session.readPublicKey(identity)
    const target = yield* devbox.authorizeSsh(input.box, key)
    const code = yield* session.connect(input.box, target, identity)
    if (code !== 0) return yield* new Failed({ detail: `ssh exited with ${code}` })
  }, Effect.mapError(failed))
).pipe(Command.withDescription("Open a shell in a box, pinning the host key boat reports"))

const readableMessage = (error: unknown): Option.Option<string> => {
  if (!Predicate.hasProperty(error, "message")) return Option.none()
  if (!Predicate.isString(error.message)) return Option.none()
  if (error.message.length === 0) return Option.none()

  return Option.some(error.message)
}

export const causeMessage = (cause: Cause.Cause<unknown>): string =>
  Option.getOrElse(readableMessage(Cause.squash(cause)), () => Cause.pretty(cause))

export const makeTether = <E, R>(provided: Layer.Layer<Devbox | Ssh, E, R>) => {
  const services = provided.pipe(
    Layer.catchCause((cause) =>
      Layer.effectContext<Devbox | Ssh, Failed, never>(Effect.fail(new Failed({ detail: causeMessage(cause) })))
    )
  )
  const boxCommand = Command.make("box").pipe(
    Command.withDescription("Start, list, enter and stop devboxes"),
    Command.withSubcommands([
      create.pipe(Command.provide(services)),
      list.pipe(Command.provide(services)),
      ssh.pipe(Command.provide(services)),
      exec.pipe(Command.provide(services)),
      stop.pipe(Command.provide(services)),
      resume.pipe(Command.provide(services)),
      fork.pipe(Command.provide(services))
    ])
  )

  return Command.make("tether").pipe(
    Command.withDescription("Durable agents and the devboxes they work in"),
    Command.withSubcommands([boxCommand, runCommand("http://localhost:7700/rpc")])
  )
}

export const version = "0.0.0"
