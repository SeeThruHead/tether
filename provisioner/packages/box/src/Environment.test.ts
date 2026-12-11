import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { EgressProxy, Runtime, SandboxName, Spec } from "@tether/sandbox"
import { type Credential, Http, Policy } from "@tether/ward"
import { Effect, Layer, Pipeable, Redacted, Ref, pipe } from "effect"
import * as Box from "./Box.ts"
import * as Egress from "./Egress.ts"
import * as Environment from "./Environment.ts"
import { Credentials, Limits, ReadOnlyPaths, SecretFiles, SecretName } from "./Needs.ts"

type Run = { readonly branch: string }

const name = SandboxName.make("box")

const gitea = SecretName.make("gitea")

const database = SecretName.make("database")

const base = Box.image(Spec.from("debian:13-slim"))

const builder = base.pipe(
  Box.install("git"),
  Box.setup("git --version"),
  Box.env("LANG", "C.UTF-8"),
  Box.file("/etc/motd", "hi")
)

const egress = Egress.proxy.pipe(
  Egress.allow<Run>(["gitea.example"], Http.reads),
  Egress.tunnel("registry.npmjs.org"),
  Egress.inject(["gitea.example"], gitea)
)

const homelab = Environment.make.pipe(Environment.egress(egress), Environment.limits({ cpus: 2, memoryGiB: 4 }))

const stranger = (
  placed: Environment.Placed<unknown, Policy.NoContext>
): Environment.Placed<never, Policy.NoContext> => ({
  ...Pipeable.Prototype,
  box: placed.box,
  environment: placed.environment
})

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
    attach: (box, command) => Effect.succeed([box, ...command]),
    rename: () => Effect.void,
    seal: () => Effect.void,
    unseal: () => Effect.void
  })

  const proxy = EgressProxy.of({
    authority: "CA",
    admit: (admission) =>
      Effect.as(
        Ref.update(admitted, (all) => [...all, admission.credentials]),
        `http://${admission.token}:proxy@proxy:1`
      )
  })

  const bare = Layer.mergeAll(Layer.succeed(Runtime, runtime), Layer.succeed(EgressProxy, proxy), BunCrypto.layer)

  const services = Layer.mergeAll(
    bare,
    Credentials.fromRecord({ [gitea]: Redacted.make("Basic real"), [database]: Redacted.make("pg-password") }),
    Layer.succeed(Limits, Limits.of({ apply: (box, limit) => note(`limit ${box} ${limit.cpus}/${limit.memoryGiB}`) })),
    Layer.succeed(
      ReadOnlyPaths,
      ReadOnlyPaths.of({ apply: (box, paths) => note(`read-only ${box} ${paths.join(",")}`) })
    ),
    Layer.succeed(
      SecretFiles,
      SecretFiles.of({
        deliver: (box, files) =>
          note(`secrets ${box} ${files.map((file) => `${file.path}=${Redacted.value(file.value)}`).join(",")}`)
      })
    )
  )

  return { calls, admitted, services, bare }
})

describe("Box", () => {
  it("describes what is inside a box: its image, files, setup, read-only paths and the secrets it holds", () => {
    const holding = builder.pipe(Box.readOnly("/work/.gitea", "/work/.gitea"), Box.secret(database, "/run/secrets/pg"))

    expect(builder.spec).toEqual(
      pipe(
        Spec.from("debian:13-slim"),
        Spec.install("git"),
        Spec.setup("git --version"),
        Spec.env("LANG", "C.UTF-8"),
        Spec.file("/etc/motd", "hi")
      )
    )
    expect([holding.readOnly, holding.held]).toEqual([
      ["/work/.gitea"],
      [{ secret: database, path: "/run/secrets/pg" }]
    ])
    expect(holding.spec).toEqual(builder.spec)
  })
})

describe("Egress", () => {
  it("describes the proxy in front of a box: the hosts, the calls, and the secrets it injects on the way out", () => {
    const call = { host: "gitea.example", method: "GET", path: "/", headers: {}, body: new Uint8Array() }

    expect([egress.policy.intercept, egress.policy.tunnel]).toEqual([["gitea.example"], ["registry.npmjs.org"]])
    expect(Policy.decide(egress.policy, call, { branch: "b" })).toEqual(Policy.allowed)
    expect(Policy.decide(egress.policy, { ...call, method: "POST" }, { branch: "b" })._tag).toBe("Deny")
    expect(egress.injections).toEqual([{ hosts: ["gitea.example"], secret: gitea, header: "authorization" }])
  })

  it("names the header an injected secret goes in, as an API key that is not an Authorization header", () => {
    const anthropic = SecretName.make("anthropic")

    expect(Egress.inject(["api.anthropic.com"], anthropic, "x-api-key")(Egress.proxy).injections).toEqual([
      { hosts: ["api.anthropic.com"], secret: anthropic, header: "x-api-key" }
    ])
  })
})

describe("Environment", () => {
  it("names what a placed box needs from its provisioner", () => {
    expect(Environment.needs(base.pipe(Environment.into(Environment.make)))).toEqual(["the egress proxy"])
    expect(
      Environment.needs(
        base.pipe(Box.readOnly("/etc"), Box.secret(database, "/run/secrets/pg"), Environment.into(homelab))
      )
    ).toEqual(["the egress proxy", "credentials", "limits", "read-only paths", "secret files"])
  })

  it("carries those needs in the types of the box, the egress, the environment and the placed box", () => {
    expectTypeOf(base).toEqualTypeOf<Box.Box<never>>()
    expectTypeOf(Box.secret(database, "/p")(base)).toEqualTypeOf<Box.Box<Credentials | SecretFiles>>()
    expectTypeOf(egress).toEqualTypeOf<Egress.Egress<EgressProxy | Credentials, Run>>()
    expectTypeOf(homelab).toEqualTypeOf<Environment.Environment<EgressProxy | Credentials | Limits, Run>>()
    expectTypeOf(Box.readOnly("/etc")(base).pipe(Environment.into(homelab))).toEqualTypeOf<
      Environment.Placed<ReadOnlyPaths | EgressProxy | Credentials | Limits, Run>
    >()
  })

  it.effect("leaves a need its provisioner does not meet unsatisfied, so the program does not compile", () =>
    Effect.gen(function* () {
      const world = yield* fakes

      const withoutReadOnly = Layer.mergeAll(
        world.bare,
        Credentials.fromRecord({}),
        Layer.succeed(Limits, Limits.of({ apply: () => Effect.void }))
      )

      const started = Environment.provision(base.pipe(Box.readOnly("/work/.gitea"), Environment.into(homelab)), {
        name,
        context: { branch: "b" },
        fresh: false
      }).pipe(Effect.scoped, Effect.provide(withoutReadOnly))

      expectTypeOf<Effect.Services<typeof started>>().toEqualTypeOf<ReadOnlyPaths>()
    })
  )

  it.effect(
    "starts the box behind its egress with the injected credentials, then applies limits, read-only paths and secrets",
    () =>
      Effect.gen(function* () {
        const world = yield* fakes

        const placed = builder.pipe(
          Box.readOnly("/work/.gitea"),
          Box.secret(database, "/run/secrets/pg"),
          Environment.into(homelab)
        )

        const sandbox = yield* Environment.provision(placed, { name, context: { branch: "b" }, fresh: false }).pipe(
          Effect.scoped,
          Effect.provide(world.services)
        )

        const [credentials] = yield* Ref.get(world.admitted)

        const calls = yield* Ref.get(world.calls)

        expect(sandbox.name).toBe("box")
        expect(calls).toEqual([
          "start box",
          "limit box 2/4",
          "read-only box /work/.gitea",
          "secrets box /run/secrets/pg=pg-password"
        ])
        expect(credentials?.map((found) => [found.hosts, Redacted.value(found.authorization), found.header])).toEqual([
          [["gitea.example"], "Basic real", "authorization"]
        ])
      })
  )

  it.effect("gives a box in a bare environment no credentials and touches nothing it did not ask for", () =>
    Effect.gen(function* () {
      const world = yield* fakes
      yield* Environment.provision(base.pipe(Environment.into(Environment.make)), {
        name,
        context: Policy.noContext,
        fresh: false
      }).pipe(Effect.scoped, Effect.provide(world.services))

      const admitted = yield* Ref.get(world.admitted)
      const calls = yield* Ref.get(world.calls)
      expect(admitted).toEqual([[]])
      expect(calls).toEqual(["start box"])
    })
  )

  it.effect("refuses, before starting it, a box whose needs this provisioner cannot meet", () =>
    Effect.gen(function* () {
      const world = yield* fakes
      const bare = Environment.make

      const attempt = (placed: Environment.Placed<never, Policy.NoContext>, layer: typeof world.bare) =>
        Environment.provision(placed, { name, context: Policy.noContext, fresh: false }).pipe(
          Effect.scoped,
          Effect.provide(layer),
          Effect.flip
        )

      const limited = yield* attempt(
        stranger(base.pipe(Environment.into(Environment.limits({ cpus: 1, memoryGiB: 1 })(bare)))),
        world.bare
      )

      const injected = yield* attempt(
        stranger(base.pipe(Environment.into(Environment.egress(Egress.inject(["x"], gitea)(Egress.proxy))(bare)))),
        world.bare
      )

      const readOnly = yield* attempt(stranger(Box.readOnly("/etc")(base).pipe(Environment.into(bare))), world.bare)

      const holding = yield* attempt(
        stranger(Box.secret(database, "/p")(base).pipe(Environment.into(bare))),
        world.bare
      )

      const unknown = yield* attempt(
        stranger(
          base.pipe(
            Environment.into(Environment.egress(Egress.inject(["x"], SecretName.make("x"))(Egress.proxy))(bare))
          )
        ),
        world.services
      )

      expect(limited.message).toBe(
        "could not provision box: this provisioner cannot provide limits, so it will not start a box that needs them"
      )
      expect(injected.message).toContain("cannot provide credentials")
      expect(readOnly.message).toContain("cannot provide read-only paths")
      expect(holding.message).toContain("cannot provide secret files")
      expect(unknown.message).toBe("could not find the secret x: no secret has that name")
      const calls = yield* Ref.get(world.calls)
      expect(calls).toEqual([])
    })
  )
})
