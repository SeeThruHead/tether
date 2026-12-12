import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Array, Effect, Layer, Option, String } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Token } from "@tether/ward"
import { Runtime, SandboxName } from "../Runtime.ts"
import * as Spec from "../Spec.ts"
import { SubnetRange } from "./BoxNetworks.ts"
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
        const confined = yield* runtime.exec(
          moved,
          "id -u; grep CapEff /proc/1/status | tr -d '\\t'; touch /etc/x 2>/dev/null || echo read-only; touch /work/w $HOME/h /tmp/t /run/secrets/s && echo writable"
        )
        yield* runtime.rename(moved, name)
        yield* runtime.remove(name)

        expect([first, again]).toEqual([{ built: true }, { built: false }])
        expect(found).toEqual(Option.some({ image: tag, token: token("tok"), running: true }))
        expect(ran).toEqual({ exitCode: 3, stdout: "built\nhttp://tok:ward@ward.invalid:1\n", stderr: "oops\n" })
        expect(Option.map(resumed, (box) => box.running)).toEqual(Option.some(true))
        expect(copied.stdout).toBe("copied\n")
        expect(confined.stdout).toBe("10100\nCapEff:0000000000000000\nread-only\nwritable\n")
        const argv = yield* runtime.attach(name, ["true"])
        const gone = yield* runtime.find(name)
        expect(argv).toEqual(["docker", "exec", "-i", name, "true"])
        expect(gone).toEqual(Option.none())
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
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const leftNetwork = yield* spawner.exitCode(
          ChildProcess.make("docker", ["network", "inspect", "tether-boxes-t"])
        )
        const resume = yield* Effect.flip(runtime.resume(SandboxName.make("tether-sandbox-nobody")))
        const seal = yield* Effect.flip(runtime.seal(SandboxName.make("tether-sandbox-nobody")))
        const unseal = yield* Effect.flip(runtime.unseal(SandboxName.make("tether-sandbox-nobody")))

        expect(build.message).toMatch(/^could not build image tether-sandbox:broken: /)
        expect(leftNetwork).not.toBe(0)
        expect([build.action, start.action, resume.action, seal.action, unseal.action]).toEqual([
          "build image tether-sandbox:broken",
          `start box ${name}`,
          "resume box tether-sandbox-nobody",
          "take tether-sandbox-nobody off the network",
          "put tether-sandbox-nobody back on the network"
        ])
      }).pipe(Effect.provide(testLayer)),
    120_000
  )

  it.live("says docker could not be run when it is missing", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Layer.build(makeDockerRuntime("/nonexistent/docker").pipe(Layer.provide(BunServices.layer)))
      )

      expect(error.action).toBe("run /nonexistent/docker container")
    }).pipe(Effect.scoped)
  )

  it.live(
    "gives each box its own network whose only way out is the gate to the ward, and does not reattach a box from elsewhere",
    () =>
      Effect.gen(function* () {
        const runtime = yield* Runtime
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const box = SandboxName.make("tether-egress-test")
        const neighbour = SandboxName.make("tether-egress-neighbour")
        const stray = SandboxName.make("tether-egress-stray")
        const spec = Spec.from("debian:13-slim")
        yield* runtime.image(spec, "tether-egress:test")
        yield* runtime.start({
          name: box,
          image: "tether-egress:test",
          token: token("e"),
          proxy: "http://e:ward@tether-gate-test:7799"
        })
        const probe = (target: string) =>
          runtime.exec(box, `timeout 5 bash -c 'exec 3<>/dev/tcp/${target}' && echo open || echo closed`)
        const subnet = yield* spawner.string(
          ChildProcess.make("docker", [
            "network",
            "inspect",
            "-f",
            "{{range .IPAM.Config}}{{.Subnet}}{{end}}",
            "tether-boxes-test-e"
          ])
        )
        const internet = yield* probe("1.1.1.1/443")
        const named = yield* probe("example.com/443")
        const gate = yield* probe("tether-gate-test/7799")
        yield* runtime.start({
          name: neighbour,
          image: "tether-egress:test",
          token: token("n"),
          proxy: "http://n:ward@tether-gate-test:7799"
        })
        const seen = yield* runtime.exec(box, `getent hosts ${neighbour} || echo unseen`)
        yield* runtime.remove(stray)
        yield* spawner.exitCode(
          ChildProcess.make("docker", [
            "run",
            "-d",
            "--name",
            stray,
            "--label",
            "tether.image=tether-egress:test",
            "--label",
            "tether.token=s",
            "tether-egress:test"
          ])
        )
        yield* runtime.seal(box)
        yield* runtime.seal(box)
        const sealedGate = yield* probe("tether-gate-test/7799")
        const sealedFound = yield* runtime.find(box)
        yield* runtime.unseal(box)
        yield* runtime.unseal(box)
        const unsealedGate = yield* probe("tether-gate-test/7799")
        const strayFound = yield* runtime.find(stray)
        const boxFound = yield* runtime.find(box)
        yield* runtime.remove(stray)
        yield* runtime.remove(neighbour)
        yield* runtime.remove(box)
        const networks = yield* spawner.string(
          ChildProcess.make("docker", [
            "network",
            "ls",
            "--filter",
            "name=^tether-boxes-test-",
            "--format",
            "{{.Name}}"
          ])
        )
        yield* spawner.exitCode(ChildProcess.make("docker", ["rm", "-f", "tether-gate-test"]))
        yield* spawner.exitCode(ChildProcess.make("docker", ["network", "rm", "tether-boxes-test"]))

        expect(String.trim(subnet)).toMatch(/^10\.214\.\d+\.\d+\/28$/)
        expect(String.trim(internet.stdout)).toBe("closed")
        expect(String.trim(named.stdout)).toBe("closed")
        expect(String.trim(gate.stdout)).toBe("open")
        expect(String.trim(seen.stdout)).toBe("unseen")
        expect(String.trim(networks)).toBe("")
        expect(String.trim(sealedGate.stdout)).toBe("closed")
        expect(Option.isSome(sealedFound)).toBe(true)
        expect(String.trim(unsealedGate.stdout)).toBe("open")
        expect(strayFound).toEqual(Option.none())
        expect(Option.isSome(boxFound)).toBe(true)
      }).pipe(
        Effect.provide(
          makeDockerRuntime("docker", {
            network: "tether-boxes-test",
            subnets: SubnetRange.make("10.214"),
            gate: "tether-gate-test",
            gateImage: "alpine/socat:latest",
            ward: { host: "host.docker.internal", port: 7799 }
          }).pipe(Layer.provideMerge(BunServices.layer))
        )
      ),
    120_000
  )

  it.live(
    "gives boxes started at once their own subnets, past a network of another size already in the range",
    () =>
      Effect.gen(function* () {
        const runtime = yield* Runtime
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const boxes = Array.makeBy(4, (index) => SandboxName.make(`tether-race-${index}`))
        const removeAll = Effect.forEach(boxes, (box) => runtime.remove(box), { discard: true })
        yield* removeAll
        yield* spawner.exitCode(ChildProcess.make("docker", ["network", "rm", "tether-race-foreign"]))
        yield* spawner.exitCode(
          ChildProcess.make("docker", ["network", "create", "--subnet", "10.215.0.0/24", "tether-race-foreign"])
        )
        yield* runtime.image(Spec.from("debian:13-slim"), "tether-race:test")
        yield* Effect.forEach(
          boxes,
          (box, index) =>
            runtime.start({
              name: box,
              image: "tether-race:test",
              token: token(`race${index}`),
              proxy: `http://race${index}:ward@tether-gate-race:7799`
            }),
          { concurrency: "unbounded", discard: true }
        )
        const subnets = yield* Effect.forEach(boxes, (_, index) =>
          spawner.string(
            ChildProcess.make("docker", [
              "network",
              "inspect",
              "-f",
              "{{range .IPAM.Config}}{{.Subnet}}{{end}}",
              `tether-boxes-race-race${index}`
            ])
          )
        )
        yield* removeAll
        yield* spawner.exitCode(ChildProcess.make("docker", ["rm", "-f", "tether-gate-race"]))
        yield* spawner.exitCode(ChildProcess.make("docker", ["network", "rm", "tether-race-foreign"]))

        const trimmed = Array.map(subnets, String.trim)
        expect(Array.dedupe(trimmed)).toHaveLength(4)
        expect(Array.every(trimmed, (subnet) => /^10\.215\.([1-9]|\d{2,3})\.\d+\/28$/.test(subnet))).toBe(true)
      }).pipe(
        Effect.provide(
          makeDockerRuntime("docker", {
            network: "tether-boxes-race",
            subnets: SubnetRange.make("10.215"),
            gate: "tether-gate-race",
            gateImage: "alpine/socat:latest",
            ward: { host: "host.docker.internal", port: 7799 }
          }).pipe(Layer.provideMerge(BunServices.layer))
        )
      ),
    120_000
  )
})
