import { Duration, Effect, Layer, Option, Schedule } from "effect"
import { SecureRandom } from "effect/crypto"
import {
  type Box,
  BoxFailed,
  BoxNotFound,
  type BoxSpec,
  BoxStatus,
  Devbox,
  DevboxError,
  type ExecRequest,
  type Labels,
  NoCapacity,
  Rejected,
  type SshTarget,
  TimedOut,
  Unreachable
} from "../Devbox.ts"
import { BoxId, BoxName, Host, type SshPublicKey, SshUser } from "../Ids.ts"
import { BoatApi, type BoatApiError, type BoatSandbox, type BoatSshKey, type BoatState } from "./BoatApi.ts"

const starting = (): BoxStatus => BoxStatus.cases.Starting.make({})

const ready = (): BoxStatus => BoxStatus.cases.Ready.make({})

const failed = (sandbox: BoatSandbox, otherwise: string): BoxStatus =>
  BoxStatus.cases.Failed.make({ reason: sandbox.error ?? otherwise })

const statusByState: Readonly<Record<BoatState, (sandbox: BoatSandbox) => BoxStatus>> = {
  init: starting,
  provisioning: starting,
  provisioned: starting,
  cloning: starting,
  ready,
  idle: ready,
  running: ready,
  archiving: () => BoxStatus.cases.Stopping.make({}),
  archived: () => BoxStatus.cases.Stopped.make({}),
  error: (sandbox) => failed(sandbox, "the machine reported an error"),
  cancelled: (sandbox) => failed(sandbox, "no machine was available, so it was removed")
}

export const boxOf = (sandbox: BoatSandbox): Box => ({
  id: BoxId.make(sandbox.id),
  name: BoxName.make(sandbox.name === undefined || sandbox.name === "" ? sandbox.id : sandbox.name),
  status: statusByState[sandbox.state](sandbox),
  labels: sandbox.labels ?? {}
})

const capacityStatuses = new Set([402, 429, 503])

const isExpired = (error: BoatApiError): boolean => error.code === "snapshot_data_expired"

const reasonOf = (id: Option.Option<BoxId>, error: BoatApiError): DevboxError["reason"] => {
  if (error.status === null) return new Unreachable({ detail: error.detail })

  if (capacityStatuses.has(error.status)) return new NoCapacity({ detail: error.detail })

  if (Option.isNone(id)) return new Rejected({ detail: error.detail })

  if (error.status === 404) return new BoxNotFound({ id: id.value })

  if (isExpired(error)) return new BoxNotFound({ id: id.value })

  return new Rejected({ detail: error.detail })
}

const devboxError =
  (id: Option.Option<BoxId>) =>
  (error: BoatApiError): DevboxError =>
    new DevboxError({ reason: reasonOf(id, error) })

const failure = (reason: DevboxError["reason"]): DevboxError => new DevboxError({ reason })

const endpointOf = (key: BoatSshKey): Option.Option<{ readonly host: string; readonly port: number }> => {
  const forwarded = /^(.+):(\d+)$/.exec(key.sshEndpoint ?? "")

  if (forwarded?.[1] !== undefined) return Option.some({ host: forwarded[1], port: Number(forwarded[2]) })

  return Option.fromNullishOr(key.machineIp).pipe(Option.map((host) => ({ host, port: 22 })))
}

export const maxExecSeconds = 600

export type BoatTimings = {
  readonly pollEvery: Duration.Duration
  readonly startWithin: Duration.Duration
  readonly stopWithin: Duration.Duration
}

export const defaultTimings: BoatTimings = {
  pollEvery: Duration.seconds(2),
  startWithin: Duration.minutes(10),
  stopWithin: Duration.minutes(10)
}

const targetWords = { Ready: "ready", Stopped: "stopped" } as const

const settled = (target: "Ready" | "Stopped") => (box: Box) => BoxStatus.isAnyOf([target, "Failed"])(box.status)

export const makeBoatDevbox = (timings: BoatTimings) =>
  Layer.effect(
    Devbox,
    Effect.gen(function* () {
      const api = yield* BoatApi
      const random = yield* SecureRandom.SecureRandom

      const idempotencyKey = random.uuidV7()

      const get = Effect.fn("BoatDevbox.get")(function* (id: BoxId) {
        yield* Effect.annotateCurrentSpan({ "box.id": id })

        return yield* api.get(id).pipe(Effect.mapBoth({ onFailure: devboxError(Option.some(id)), onSuccess: boxOf }))
      })

      const waitFor = Effect.fnUntraced(function* (id: BoxId, target: "Ready" | "Stopped", within: Duration.Duration) {
        const box = yield* get(id).pipe(
          Effect.repeat({ schedule: Schedule.spaced(timings.pollEvery), until: settled(target) }),
          Effect.timeoutOrElse({
            duration: within,
            orElse: () => Effect.fail(failure(new TimedOut({ id, waitingFor: targetWords[target] })))
          })
        )

        if (BoxStatus.guards.Failed(box.status)) return yield* failure(new BoxFailed({ id, detail: box.status.reason }))

        return box
      })

      const create = Effect.fn("BoatDevbox.create")(function* (spec: BoxSpec) {
        const key = yield* idempotencyKey

        const sandbox = yield* api
          .create(
            {
              type: spec.size,
              ttlSeconds: Duration.toSeconds(spec.idleStop),
              labels: spec.labels,
              ...(spec.name === undefined ? {} : { name: spec.name })
            },
            key
          )
          .pipe(Effect.mapError(devboxError(Option.none())))

        const id = BoxId.make(sandbox.id)
        yield* Effect.annotateCurrentSpan({ "box.id": id })

        return yield* waitFor(id, "Ready", timings.startWithin)
      })

      const page = (labels: Labels, cursor: Option.Option<string>): Effect.Effect<ReadonlyArray<Box>, DevboxError> =>
        api.list(labels, cursor).pipe(
          Effect.mapError(devboxError(Option.none())),
          Effect.flatMap((result) =>
            Option.match(result.nextCursor, {
              onNone: () => Effect.succeed(result.sandboxes.map(boxOf)),
              onSome: (next) =>
                page(labels, Option.some(next)).pipe(Effect.map((rest) => [...result.sandboxes.map(boxOf), ...rest]))
            })
          )
        )

      const list = Effect.fn("BoatDevbox.list")(function* (labels: Labels) {
        return yield* page(labels, Option.none())
      })

      const stop = Effect.fn("BoatDevbox.stop")(function* (id: BoxId) {
        yield* Effect.annotateCurrentSpan({ "box.id": id })
        yield* api.stop(id).pipe(Effect.mapError(devboxError(Option.some(id))))

        return yield* waitFor(id, "Stopped", timings.stopWithin)
      })

      const resume = Effect.fn("BoatDevbox.resume")(function* (id: BoxId) {
        yield* Effect.annotateCurrentSpan({ "box.id": id })
        yield* api.resume(id).pipe(Effect.mapError(devboxError(Option.some(id))))

        return yield* waitFor(id, "Ready", timings.startWithin)
      })

      const fork = Effect.fn("BoatDevbox.fork")(function* (id: BoxId, labels: Labels) {
        yield* Effect.annotateCurrentSpan({ "box.source": id })
        const key = yield* idempotencyKey
        const sandbox = yield* api.fork(id, labels, key).pipe(Effect.mapError(devboxError(Option.some(id))))

        return yield* waitFor(BoxId.make(sandbox.id), "Ready", timings.startWithin)
      })

      const exec = Effect.fn("BoatDevbox.exec")(function* (id: BoxId, request: ExecRequest) {
        yield* Effect.annotateCurrentSpan({ "box.id": id })
        const timeoutSeconds = Math.ceil(Duration.toSeconds(request.timeout))

        if (timeoutSeconds < 1)
          return yield* failure(new Rejected({ detail: "a command needs a timeout of at least one second" }))

        if (timeoutSeconds > maxExecSeconds)
          return yield* failure(new Rejected({ detail: `boat runs a command for at most ${maxExecSeconds} seconds` }))

        const result = yield* api
          .command(id, {
            command: request.command,
            timeoutSeconds,
            ...(request.cwd === undefined ? {} : { cwd: request.cwd })
          })
          .pipe(Effect.mapError(devboxError(Option.some(id))))

        return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, timedOut: result.timedOut }
      })

      const authorizeSsh = Effect.fn("BoatDevbox.authorizeSsh")(function* (id: BoxId, key: SshPublicKey) {
        yield* Effect.annotateCurrentSpan({ "box.id": id })
        const granted = yield* api.sshKey(id, key).pipe(Effect.mapError(devboxError(Option.some(id))))
        const endpoint = endpointOf(granted)

        if (Option.isNone(endpoint))
          return yield* failure(
            new BoxFailed({ id, detail: "boat gave no SSH address; the box may still be starting" })
          )

        const target: SshTarget = {
          host: Host.make(endpoint.value.host),
          port: endpoint.value.port,
          user: SshUser.make(granted.sshUser),
          hostKey: granted.hostKey
        }

        return target
      })

      return Devbox.of({ create, get, list, stop, resume, fork, exec, authorizeSsh })
    })
  )

export const BoatDevbox = makeBoatDevbox(defaultTimings)
