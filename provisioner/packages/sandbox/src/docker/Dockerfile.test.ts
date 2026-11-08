import { describe, expect, it } from "@effect/vitest"
import { pipe } from "effect"
import * as Spec from "../Spec.ts"
import { dockerfile } from "./DockerRuntime.ts"

const base = pipe(Spec.from("debian:13-slim"), Spec.install("git", "curl", "git"))

describe("the Dockerfile for a spec", () => {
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
