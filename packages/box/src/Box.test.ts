import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Runtime, SandboxName, Spec } from "@tether/sandbox"
import { type Credential, Http, Policy, Ward } from "@tether/ward"
import { Effect, Layer, Option, Redacted, Ref, Stream, pipe } from "effect"
import * as Box from "./Box.ts"

type Run = { readonly branch: string }

const name = SandboxName.make("box")

const base = Box.image(Spec.from("debian:13-slim"))

const reviewer = base.pipe(
  Box.install("git"),
  Box.setup("git --version"),
  Box.env("LANG", "C.UTF-8"),
  Box.allow<Run>(["gitea.example"], Http.reads),
  Box.tunnel("registry.npmjs.org"),
  Box.credential(["gitea.example"], Box.SecretName.make("gitea")),
  Box.limits({ cpus: 2, memoryGiB: 4 })
)

const fakes = Effect.gen(function* () {
  const calls = yield* Ref.make<ReadonlyArray<string>>([])
  const admitted = yield* Ref.make<ReadonlyArray<ReadonlyArray<Credential>>>([])
  const note = (call: string) => Ref.update(calls, (all) => [...all, call])

  const runtime = Runtime.of({
    image: () => Effect.succeed({ built: true }),
    find: () => Effect.succeedNone,
    start: (box) => note(`start ${box.name}`),
    resume: () => Effect.void,
    exec: () => Effect.succeed({ exitCode: 0, stdout: "", stderr: "" }),
    remove: () => Effect.void,
    upload: () => Effect.void,
    attach: (box, command) => [box, ...command],
    rename: () => Effect.void,
    seal: () => Effect.void,
    unseal: () => Effect.void
  })
  const ward = Ward.of({
    authority: "CA",
    decisions: Stream.empty,
    admit: (admission) =>
      Effect.as(
        Ref.update(admitted, (all) => [...all, admission.credentials]),
        `http://${admission.token}:ward@ward:1`
      )
  })
  const bare = Layer.mergeAll(Layer.succeed(Runtime, runtime), Layer.succeed(Ward, ward), BunCrypto.layer)
  const services = Layer.mergeAll(
    bare,
    Box.Credentials.fromRecord({ [Box.SecretName.make("gitea")]: Redacted.make("Basic real") }),
    Layer.succeed(
      Box.Limits,
      Box.Limits.of({ apply: (box, limit) => note(`limit ${box} ${limit.cpus}/${limit.memoryGiB}`) })
    ),
    Layer.succeed(
      Box.ReadOnlyPaths,
      Box.ReadOnlyPaths.of({ apply: (box, paths) => note(`read-only ${box} ${paths.join(",")}`) })
    )
  )

  return { calls, admitted, services, bare }
})

describe("Box", () => {
  it("builds the image, the ward's policy and the box's needs from one pipe", () => {
    expect(reviewer.spec).toEqual(
      pipe(Spec.from("debian:13-slim"), Spec.install("git"), Spec.setup("git --version"), Spec.env("LANG", "C.UTF-8"))
    )
    expect([reviewer.policy.intercept, reviewer.policy.tunnel]).toEqual([["gitea.example"], ["registry.npmjs.org"]])
    expect(
      Policy.decide(
        reviewer.policy,
        { host: "gitea.example", method: "GET", path: "/", headers: {}, body: new Uint8Array() },
        { branch: "x" }
      )
    ).toEqual(Policy.allowed)
    expect(reviewer.grants).toEqual([{ hosts: ["gitea.example"], secret: "gitea" }])
    expect(Box.facets(reviewer)).toEqual(["credentials", "limits"])
    expect(Box.facets(base)).toEqual([])
    expect(Box.readOnly("/work/.gitea", "/work/.gitea")(base).readOnly).toEqual(["/work/.gitea"])
  })

  it("carries what a box needs from its provisioner in its type", () => {
    expectTypeOf(base).toEqualTypeOf<Box.Box<never, unknown>>()
    expectTypeOf(reviewer).toEqualTypeOf<Box.Box<Box.Credentials | Box.Limits, Run>>()
    expectTypeOf(Box.readOnly("/etc")(reviewer)).toEqualTypeOf<
      Box.Box<Box.Credentials | Box.Limits | Box.ReadOnlyPaths, Run>
    >()
    expectTypeOf<Box.Limits>().toExtend<Effect.Services<ReturnType<typeof Box.provision<Box.Limits, Run>>>>()
  })

  it.effect("leaves a need its provisioner does not meet unsatisfied, so the program does not compile", () =>
    Effect.gen(function* () {
      const world = yield* fakes
      const withoutReadOnly = Layer.mergeAll(
        world.bare,
        Box.Credentials.fromRecord({}),
        Layer.succeed(Box.Limits, Box.Limits.of({ apply: () => Effect.void }))
      )
      const started = Box.provision(Box.readOnly("/work/.gitea")(reviewer), {
        name,
        context: { branch: "b" },
        fresh: false
      }).pipe(Effect.scoped, Effect.provide(withoutReadOnly))

      expectTypeOf<Effect.Services<typeof started>>().toEqualTypeOf<Box.ReadOnlyPaths>()
    })
  )

  it.effect("starts the box with its own credentials at the ward, then enforces its limits and read-only paths", () =>
    Effect.gen(function* () {
      const world = yield* fakes
      const sandbox = yield* Box.provision(Box.readOnly("/work/.gitea")(reviewer), {
        name,
        context: { branch: "tether/box" },
        fresh: false
      }).pipe(Effect.scoped, Effect.provide(world.services))
      const [credentials] = yield* Ref.get(world.admitted)

      expect(sandbox.name).toBe("box")
      expect(yield* Ref.get(world.calls)).toEqual(["start box", "limit box 2/4", "read-only box /work/.gitea"])
      expect(credentials?.map((found) => [found.hosts, Redacted.value(found.authorization)])).toEqual([
        [["gitea.example"], "Basic real"]
      ])
    })
  )

  it.effect("gives a box that asks for no credentials none, and touches nothing it did not ask for", () =>
    Effect.gen(function* () {
      const world = yield* fakes
      yield* Box.provision(base, { name, context: undefined, fresh: false }).pipe(
        Effect.scoped,
        Effect.provide(world.services)
      )

      expect(yield* Ref.get(world.admitted)).toEqual([[]])
      expect(yield* Ref.get(world.calls)).toEqual(["start box"])
    })
  )

  it.effect("refuses a box whose needs this provisioner cannot meet, before starting it", () =>
    Effect.gen(function* () {
      const world = yield* fakes
      const stranger: Box.Box<never, unknown> = { ...base, limit: Option.some({ cpus: 1, memoryGiB: 1 }) }
      const lent: Box.Box<never, unknown> = { ...base, grants: [{ hosts: ["x"], secret: Box.SecretName.make("x") }] }
      const bare = world.bare
      const limited = yield* Box.provision(stranger, { name, context: undefined, fresh: false }).pipe(
        Effect.scoped,
        Effect.provide(bare),
        Effect.flip
      )
      const unlent = yield* Box.provision(lent, { name, context: undefined, fresh: false }).pipe(
        Effect.scoped,
        Effect.provide(bare),
        Effect.flip
      )
      const unknown = yield* Box.provision(lent, { name, context: undefined, fresh: false }).pipe(
        Effect.scoped,
        Effect.provide(world.services),
        Effect.flip
      )

      expect(limited.message).toBe(
        "could not provision box: this provisioner cannot enforce limits, so it will not start a box that asks for them"
      )
      expect(unlent.message).toContain("cannot enforce credentials")
      expect(unknown.message).toBe("could not find the secret x: no secret has that name")
      expect(yield* Ref.get(world.calls)).toEqual([])
    })
  )
})
