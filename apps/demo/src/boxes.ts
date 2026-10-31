import { Spec } from "@tether/sandbox"
import { pipe } from "effect"

export const debian = pipe(Spec.from("debian:13-slim"), Spec.install("bash", "curl", "git"))

export const github = (spec: Spec.Spec): Spec.Spec =>
  pipe(
    spec,
    Spec.install("gh"),
    Spec.env("GH_TOKEN", "held-by-the-ward"),
    Spec.setup("git config --system user.name tether && git config --system user.email tether@localhost")
  )

export const node = (spec: Spec.Spec): Spec.Spec => pipe(spec, Spec.install("nodejs", "npm"))

export const coding = pipe(debian, github)

export const codingWithNode = pipe(coding, node)
