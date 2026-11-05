import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { Effect, pipe } from "effect"
import { dockerfile } from "./docker/DockerRuntime.ts"
import * as Spec from "./Spec.ts"

const base = pipe(Spec.from("debian:13-slim"), Spec.install("git", "curl", "git"))

describe("Spec", () => {
  it("keeps packages sorted and once each, and removes them", () => {
    expect(base.packages).toEqual(["curl", "git"])
    expect(pipe(base, Spec.uninstall("git")).packages).toEqual(["curl"])
  })

  it("sets and unsets env, adds files and setup steps in order", () => {
    const tweaked = pipe(
      base,
      Spec.env("A", "1"),
      Spec.env("B", "2"),
      Spec.unsetEnv("A"),
      Spec.file("/etc/x", "x"),
      Spec.setup("one"),
      Spec.setup("two")
    )

    expect([tweaked.env, tweaked.files, tweaked.setup]).toEqual([{ B: "2" }, { "/etc/x": "x" }, ["one", "two"]])
  })

  it.effect("hashes the same spec the same however it was built, and a tweak to something else", () =>
    Effect.gen(function* () {
      const one = yield* Spec.hash(pipe(base, Spec.env("A", "1"), Spec.env("B", "2")))
      const two = yield* Spec.hash(
        pipe(Spec.from("debian:13-slim"), Spec.install("curl", "git"), Spec.env("B", "2"), Spec.env("A", "1"))
      )
      const other = yield* Spec.hash(pipe(base, Spec.env("A", "1")))

      expect(one).toBe(two)
      expect(one).not.toBe(other)
      expect(one).toMatch(/^[0-9a-f]{16}$/)
    }).pipe(Effect.provide(BunCrypto.layer))
  )

  it("writes a Dockerfile that installs, copies, runs setup, sets env, and ends as the box user", () => {
    expect(dockerfile(pipe(base, Spec.file("/etc/x", "hello"), Spec.setup("echo hi"), Spec.env("A", "a b")))).toBe(
      [
        "FROM debian:13-slim",
        "RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends curl git && rm -rf /var/lib/apt/lists/*",
        `RUN mkdir -p "$(dirname '/etc/x')" && echo aGVsbG8= | base64 -d > '/etc/x'`,
        "RUN echo hi",
        'ENV A="a b"',
        "RUN (useradd -u 10100 -U -m -d /home/box -s /bin/sh box || adduser -D -u 10100 -h /home/box box) && install -d -o 10100 -g 10100 /work /home/box",
        "WORKDIR /work",
        "USER 10100:10100",
        'CMD ["sleep", "infinity"]'
      ].join("\n")
    )
    expect(dockerfile(Spec.from("alpine"))).not.toContain("apt-get")
  })
})
