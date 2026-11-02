import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { Policy, type Token, Ward, WardError } from "@tether/ward"
import { Context, Effect, Layer, Option, Ref, Stream } from "effect"
import { EgressProxy } from "./EgressProxy.ts"
import { Runtime, SandboxName } from "./Runtime.ts"
import { Sandbox, warded } from "./Sandbox.ts"
import * as Spec from "./Spec.ts"

type Box = { readonly image: string; readonly token: Token; readonly running: boolean }

class World extends Context.Service<
  World,
  {
    readonly images: Ref.Ref<ReadonlyArray<string>>
    readonly boxes: Ref.Ref<ReadonlyMap<string, Box>>
    readonly calls: Ref.Ref<ReadonlyArray<string>>
  }
>()("test/World") {
  static readonly layer = Layer.effect(
    World,
    Effect.all({
      images: Ref.make<ReadonlyArray<string>>([]),
      boxes: Ref.make<ReadonlyMap<string, Box>>(new Map()),
      calls: Ref.make<ReadonlyArray<string>>([])
    })
  )
}

const note = (world: World["Service"], call: string) => Ref.update(world.calls, (calls) => [...calls, call])

const fakeRuntime = Layer.effect(
  Runtime,
  Effect.gen(function* () {
    const world = yield* World

    return Runtime.of({
      image: Effect.fnUntraced(function* (_, tag: string) {
        const built = !(yield* Ref.get(world.images)).includes(tag)
        yield* Ref.update(world.images, (images) => [...images, tag])
        return { built }
      }),
      find: (name) => Effect.map(Ref.get(world.boxes), (boxes) => Option.fromNullishOr(boxes.get(name))),
      start: (box) =>
        Effect.andThen(
          note(world, `start ${box.name} ${box.proxy}`),
          Ref.update(
            world.boxes,
            (boxes) => new Map([...boxes, [box.name, { image: box.image, token: box.token, running: true }]])
          )
        ),
      resume: (name) => note(world, `resume ${name}`),
      exec: (name, command) => Effect.succeed({ exitCode: 0, stdout: `${name}: ${command}`, stderr: "" }),
      remove: (name) =>
        Effect.andThen(
          note(world, `remove ${name}`),
          Ref.update(world.boxes, (boxes) => new Map([...boxes].filter(([key]) => key !== name)))
        ),
      upload: (name, from, to) => note(world, `upload ${from} ${name}:${to}`),
      attach: (name, command) => Effect.succeed(["attach", name, ...command]),
      rename: (from, to) => note(world, `rename ${from} ${to}`),
      seal: (name) => note(world, `seal ${name}`),
      unseal: (name) => note(world, `unseal ${name}`)
    })
  })
)

const fakeWard = (down: boolean) =>
  Layer.succeed(
    Ward,
    Ward.of({
      authority: "CA",
      decisions: Stream.empty,
      admit: (admission) =>
        down
          ? Effect.fail(new WardError({ box: admission.box, cause: "no certificates" }))
          : Effect.succeed(`http://${admission.token}:ward@ward:1`)
    })
  )

const sandbox = (fresh: boolean, spec = Spec.from("debian:13-slim")) =>
  Sandbox.layer({
    name: SandboxName.make("box"),
    spec,
    policy: Policy.make({}),
    context: undefined,
    credentials: [],
    fresh
  })

const open = (fresh: boolean, spec?: Spec.Spec) =>
  Effect.gen(function* () {
    const found = yield* Sandbox
    return { reused: found.reused, ran: yield* found.exec("echo hi") }
  }).pipe(Effect.provide(sandbox(fresh, spec)))

const testLayer = Layer.mergeAll(
  fakeRuntime,
  EgressProxy.ward.pipe(Layer.provide(fakeWard(false))),
  BunCrypto.layer
).pipe(Layer.provideMerge(World.layer))

describe("Sandbox", () => {
  it.effect("builds the image and starts the box the first time, then reuses both", () =>
    Effect.gen(function* () {
      const first = yield* open(false)
      const second = yield* open(false)
      const world = yield* World
      const calls = yield* Ref.get(world.calls)

      expect([first.reused, second.reused]).toEqual([
        { image: false, box: false },
        { image: true, box: true }
      ])
      expect(first.ran.stdout).toBe("box: echo hi")
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatch(/^start box http:\/\/.+:ward@ward:1$/)
    }).pipe(Effect.provide(testLayer))
  )

  it.effect("starts a stopped box again, and replaces a box built from another spec", () =>
    Effect.gen(function* () {
      const world = yield* World
      yield* open(false)
      yield* Ref.update(
        world.boxes,
        (boxes) => new Map([...boxes].map(([name, box]) => [name, { ...box, running: false }]))
      )
      yield* open(false)
      const changed = yield* open(false, Spec.install("git")(Spec.from("debian:13-slim")))

      expect(yield* Ref.get(world.calls)).toEqual([
        expect.stringMatching(/^start box/),
        "resume box",
        expect.stringMatching(/^start box/)
      ])
      expect(changed.reused).toEqual({ image: false, box: false })
    }).pipe(Effect.provide(testLayer))
  )

  it.effect("copies files into the box, seals and unseals it, names the command that talks to it, and removes it", () =>
    Effect.gen(function* () {
      const command = yield* Effect.gen(function* () {
        const found = yield* Sandbox
        yield* found.upload("/host/pi-env", "/usr/local/bin/pi-env")
        yield* found.seal
        yield* found.unseal
        yield* found.remove
        return yield* found.attach(["/usr/local/bin/pi-env"])
      }).pipe(Effect.provide(sandbox(false)))

      expect(command).toEqual(["attach", "box", "/usr/local/bin/pi-env"])
      expect((yield* Ref.get((yield* World).calls)).slice(1)).toEqual([
        "upload /host/pi-env box:/usr/local/bin/pi-env",
        "seal box",
        "unseal box",
        "remove box"
      ])
    }).pipe(Effect.provide(testLayer))
  )

  it.effect("removes the box first when asked for a fresh one", () =>
    Effect.gen(function* () {
      yield* open(false)
      const fresh = yield* open(true)

      expect(fresh.reused).toEqual({ image: true, box: false })
      expect((yield* Ref.get((yield* World).calls))[1]).toBe("remove box")
    }).pipe(Effect.provide(testLayer))
  )

  it.effect("reports a box the egress proxy will not admit as a SandboxError", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        open(false).pipe(Effect.provide(EgressProxy.ward.pipe(Layer.provide(fakeWard(true)))))
      )

      expect(error.message).toBe("could not admit box to the egress proxy: the ward could not admit box")
    }).pipe(Effect.provide(Layer.mergeAll(fakeRuntime, BunCrypto.layer).pipe(Layer.provideMerge(World.layer))))
  )

  it("adds the ward's certificate to an image and trusts it", () => {
    const spec = warded(Spec.from("debian:13-slim"), "CA")

    expect(spec.files["/usr/local/share/ca-certificates/tether-ward.crt"]).toBe("CA")
    expect([spec.packages, spec.setup, spec.env["NODE_EXTRA_CA_CERTS"]]).toEqual([
      ["ca-certificates"],
      ["update-ca-certificates"],
      "/etc/ssl/certs/ca-certificates.crt"
    ])
  })
})
