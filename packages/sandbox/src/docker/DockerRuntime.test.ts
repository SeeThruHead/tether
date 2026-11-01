import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Token } from "@tether/ward"
import { Runtime, SandboxName } from "../Runtime.ts"
import * as Spec from "../Spec.ts"
import { DockerRuntime, makeDockerRuntime } from "./DockerRuntime.ts"

const name = SandboxName.make("tether-sandbox-test")
const token = (text: string) => Token.make(text)
const tag = "tether-sandbox:test"

const testLayer = DockerRuntime.pipe(Layer.provideMerge(BunServices.layer))

describe("DockerRuntime", () => {
  it.live(
    "builds an image once, starts, finds, runs in, resumes and removes a box",
    () =>
      Effect.gen(function* () {
        const runtime = yield* Runtime
        const spec = Spec.setup("echo built > /built")(Spec.from("debian:13-slim"))

        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        yield* runtime.remove(name)
        yield* spawner.exitCode(ChildProcess.make("docker", ["rmi", "-f", tag]))
        const first = yield* runtime.image(spec, tag)
        const again = yield* runtime.image(spec, tag)
        yield* runtime.start({ name, image: tag, token: token("tok"), proxy: "http://tok:ward@ward.invalid:1" })
        const found = yield* runtime.find(name)
        const ran = yield* runtime.exec(name, "cat /built; echo $HTTPS_PROXY; echo oops >&2; exit 3")
        yield* runtime.exec(name, "kill 1")
        yield* runtime.resume(name)
        const resumed = yield* runtime.find(name)
        const moved = SandboxName.make("tether-sandbox-test-moved")
        yield* runtime.remove(moved)
        yield* runtime.upload(name, "package.json", "/work/copied.json")
        yield* runtime.rename(name, moved)
        const copied = yield* runtime.exec(moved, "test -s /work/copied.json && echo copied")
        yield* runtime.rename(moved, name)
        yield* runtime.remove(name)

        expect([first, again]).toEqual([{ built: true }, { built: false }])
        expect(found).toEqual(Option.some({ image: tag, token: token("tok"), running: true }))
        expect(ran).toEqual({ exitCode: 3, stdout: "built\nhttp://tok:ward@ward.invalid:1\n", stderr: "oops\n" })
        expect(Option.map(resumed, (box) => box.running)).toEqual(Option.some(true))
        expect(copied.stdout).toBe("copied\n")
        expect(runtime.attach(name, ["true"])).toEqual(["docker", "exec", "-i", name, "true"])
        expect(yield* runtime.find(name)).toEqual(Option.none())
      }).pipe(Effect.provide(testLayer)),
    120_000
  )

  it.live(
    "says what failed when docker refuses",
    () =>
      Effect.gen(function* () {
        const runtime = yield* Runtime
        const build = yield* Effect.flip(
          runtime.image(Spec.setup("exit 7")(Spec.from("debian:13-slim")), "tether-sandbox:broken")
        )
        const start = yield* Effect.flip(
          runtime.start({ name, image: "tether-sandbox:missing", token: token("t"), proxy: "p" })
        )
        const resume = yield* Effect.flip(runtime.resume(SandboxName.make("tether-sandbox-nobody")))

        expect(build.message).toMatch(/^could not build image tether-sandbox:broken: /)
        expect([build.action, start.action, resume.action]).toEqual([
          "build image tether-sandbox:broken",
          `start box ${name}`,
          "resume box tether-sandbox-nobody"
        ])
      }).pipe(Effect.provide(testLayer)),
    120_000
  )

  it.live("says docker could not be run when it is missing", () =>
    Effect.gen(function* () {
      const runtime = yield* Runtime
      const error = yield* Effect.flip(runtime.find(name))

      expect(error.action).toBe("run docker inspect")
    }).pipe(Effect.provide(makeDockerRuntime("/nonexistent/docker").pipe(Layer.provide(BunServices.layer))))
  )
})
