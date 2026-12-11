import { describe, expect, it } from "@effect/vitest"
import { Clock, Duration, Effect, Layer, Ref } from "effect"
import { RpcTest } from "effect/rpc"
import { BoxName, Boxes, ProvisionerError } from "./Boxes.ts"
import { BoxesClient } from "./BoxesClient.ts"
import * as Bridge from "./Bridge.ts"

const box = BoxName.make("tether-run")

const stub = (seen: Ref.Ref<ReadonlyArray<string>>) =>
  Boxes.toLayer(
    Effect.succeed({
      claim: (input) =>
        Effect.succeed({ name: input.name, image: "tether-box:abc", token: "t", reused: { image: true, box: false } }),
      find: (input) => Effect.succeed(input.name === box ? { name: box, image: "i", token: "t", running: true } : null),
      exec: (input) =>
        input.command === "fail"
          ? Effect.fail(new ProvisionerError({ action: "run fail", detail: "no" }))
          : Effect.succeed({ exitCode: 0, stdout: input.command, stderr: "" }),
      upload: (input) =>
        Ref.update(seen, (all) => [...all, `upload ${input.path} ${input.content.length} ${input.executable}`]),
      download: (input) => Effect.succeed(input.path === "/home/box/kept" ? new Uint8Array([4, 5]) : null),
      resume: (input) => Ref.update(seen, (all) => [...all, `resume ${input.name}`]),
      seal: (input) => Ref.update(seen, (all) => [...all, `seal ${input.name}`]),
      unseal: (input) => Ref.update(seen, (all) => [...all, `unseal ${input.name}`]),
      rename: (input) => Ref.update(seen, (all) => [...all, `rename ${input.from} ${input.to}`]),
      release: (input) => Ref.update(seen, (all) => [...all, `release ${input.name}`]),
      attach: (input) => Effect.succeed(["ssh", input.name, ...input.command])
    })
  )

describe("BoxesClient", () => {
  it.effect("calls the provisioner's Boxes group and passes its errors on", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([])

      const result = yield* Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(Boxes)
        const boxes = BoxesClient.fromClient(client)

        const claimed = yield* boxes.claim({
          name: box,
          spec: { from: "debian:13-slim", packages: [], env: {}, files: {}, setup: [] },
          proxy: { host: "gate", port: 7701, authority: "CA" },
          size: null,
          secrets: [],
          readOnly: [],
          fresh: false
        })

        const found = yield* boxes.find(box)
        const missing = yield* boxes.find(BoxName.make("nobody"))
        const ran = yield* boxes.exec(box, "echo hi")
        const failed = yield* Effect.flip(boxes.exec(box, "fail"))
        yield* boxes.upload(box, "/home/box/pi-env", new Uint8Array([1, 2, 3]), true)
        const kept = yield* boxes.download(box, "/home/box/kept")
        const absent = yield* boxes.download(box, "/home/box/absent")
        yield* boxes.resume(box)
        yield* boxes.seal(box)
        yield* boxes.unseal(box)
        yield* boxes.rename(box, BoxName.make("tether-other"))
        yield* boxes.release(box)
        const argv = yield* boxes.attach(box, ["pi-env"])

        return { claimed, found, missing, ran, failed, argv, kept, absent }
      }).pipe(Effect.provide(stub(seen)), Effect.scoped)

      const calls = yield* Ref.get(seen)

      expect(result.claimed.token).toBe("t")
      expect(result.found?.running).toBe(true)
      expect(result.missing).toBeNull()
      expect(result.ran.stdout).toBe("echo hi")
      expect(result.failed.message).toBe("could not run fail: no")
      expect(result.argv).toEqual(["ssh", "tether-run", "pi-env"])
      expect(result.kept).toEqual(new Uint8Array([4, 5]))
      expect(result.absent).toBeNull()
      expect(calls).toEqual([
        "upload /home/box/pi-env 3 true",
        "resume tether-run",
        "seal tether-run",
        "unseal tether-run",
        "rename tether-run tether-other",
        "release tether-run"
      ])
    })
  )

  it.effect("off the provisioner's host, attaches through the relay to the provisioner's attach socket", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<string>>([])

      const result = yield* Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(Boxes)
        const boxes = BoxesClient.remote(client, "http://provisioner:7710/rpc")
        const argv = yield* boxes.attach(box, ["/home/box/pi-env"])
        const refused = yield* Effect.flip(boxes.attach(box, ["fail"]))

        return { argv, refused }
      }).pipe(
        Effect.provide(
          Boxes.toLayer(
            Effect.succeed({
              claim: () => Effect.die("unused"),
              find: () => Effect.die("unused"),
              exec: () => Effect.die("unused"),
              upload: () => Effect.die("unused"),
              download: () => Effect.die("unused"),
              resume: () => Effect.die("unused"),
              seal: () => Effect.die("unused"),
              unseal: () => Effect.die("unused"),
              rename: () => Effect.die("unused"),
              release: () => Effect.die("unused"),
              attach: (input) =>
                input.command[0] === "fail"
                  ? Effect.fail(new ProvisionerError({ action: `attach to ${input.name}`, detail: "no such box" }))
                  : Effect.as(
                      Ref.update(seen, (all) => [...all, input.name]),
                      ["docker", "exec", "-i"]
                    )
            })
          )
        ),
        Effect.scoped
      )

      expect(result.argv).toEqual([
        process.execPath,
        Bridge.script,
        "ws://provisioner:7710/attach",
        "tether-run",
        "/home/box/pi-env"
      ])
      const attached = yield* Ref.get(seen)

      expect(result.refused.message).toBe("could not attach to tether-run: no such box")
      expect(attached).toEqual(["tether-run"])
    })
  )

  it.live("says when it cannot reach the provisioner", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(
        Effect.flatMap(Effect.service(BoxesClient), (boxes) => boxes.find(box)).pipe(
          Effect.provide(BoxesClient.layer("http://127.0.0.1:9/rpc", Duration.zero))
        )
      )

      expect(failed.message).toMatch(/^could not reach the provisioner: HttpError TransportError: \S/)
      expect(Layer.isLayer(BoxesClient.layer("http://x"))).toBe(true)
    })
  )

  it.live("keeps trying a call that is safe to repeat while the provisioner restarts, but never an exec", () =>
    Effect.gen(function* () {
      const layer = BoxesClient.layer("http://127.0.0.1:9/rpc", Duration.seconds(3))
      const started = yield* Clock.currentTimeMillis
      yield* Effect.flip(
        Effect.flatMap(Effect.service(BoxesClient), (boxes) => boxes.find(box)).pipe(Effect.provide(layer))
      )
      const found = yield* Clock.currentTimeMillis
      yield* Effect.flip(
        Effect.flatMap(Effect.service(BoxesClient), (boxes) => boxes.exec(box, "true")).pipe(Effect.provide(layer))
      )
      const executed = yield* Clock.currentTimeMillis

      expect(found - started).toBeGreaterThanOrEqual(2000)
      expect(executed - found).toBeLessThan(1000)
    })
  )
})
