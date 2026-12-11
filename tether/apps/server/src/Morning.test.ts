import { BunServices } from "@effect/platform-bun"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Layer, Option, Ref } from "effect"
import { Chat } from "./chat/Chat.ts"
import { TimeZone } from "./Cron.ts"
import { forRooms, sendSummary, summarize, targetOf } from "./Morning.ts"
import { type RoomMessage, RoomChannel, Rooms } from "./Rooms.ts"
import type { RunRow } from "./RunsRepo.ts"
import { runsRepo } from "./testing.fixtures.ts"

const at = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-10T07:00:00Z"))

const row = (overrides: Partial<RunRow>): RunRow => ({
  id: "run-1",
  workflow: "Label",
  trigger: "watch",
  status: "done",
  input: "{}",
  output: null,
  error: null,
  trace_id: null,
  started_at: at,
  ended_at: at,
  steps: 3,
  cost: null,
  resumes: 0,
  latest: null,
  ...overrides
})

const console = "https://tether.example"

describe("summarize", () => {
  it("says nothing ran when nothing did", () => {
    expect(summarize([], console)).toBe("**tether, the last 24 hours**\nNothing ran.")
  })

  it("lists failures with their first line and run, what is still going, Codex findings, and counts what finished", () => {
    const text = summarize(
      [
        row({
          id: "r-failed",
          workflow: "Review",
          status: "failed",
          input: '{"owner":"sth","repo":"sth-life"}',
          error: "\u001B[31mpush 1 failed: exit 1\u001B[0m\nlefthook output"
        }),
        row({
          id: "r-going",
          workflow: "Review",
          status: "running",
          ended_at: null,
          latest: "waiting: round 1 for review on #3"
        }),
        row({
          id: "r-codex",
          workflow: "CodexReview",
          input: '{"owner":"sth","repo":"tether","sha":"971cafe0000"}',
          output: '{"must":1,"should":2,"issue":"https://gitea.example/sth/tether/issues/4"}'
        }),
        row({ id: "r-clean", workflow: "CodexReview", output: '{"must":0,"should":0,"issue":null}' }),
        row({ id: "r-label", workflow: "Label" })
      ],
      console
    )

    expect(text).toBe(
      [
        "**tether, the last 24 hours**",
        "5 runs: 3 done, 1 failed, 1 still going.",
        "**Failed**",
        "- Review sth/sth-life: push 1 failed: exit 1 <https://tether.example/console/runs/r-failed>",
        "**Still going**",
        "- Review: waiting: round 1 for review on #3 <https://tether.example/console/runs/r-going>",
        "**Codex review**",
        "- 2 commits reviewed, 1 clean",
        "- 1 MUST, 2 SHOULD: <https://gitea.example/sth/tether/issues/4>",
        "**Done**",
        "- CodexReview 2, Label 1"
      ].join("\n")
    )
  })

  it("names the line that says what went wrong, not the banner a tool printed first", () => {
    const banner = "\u001B[38;2;56;56;56m\u256D\u2500\u2500\u2500\u256E\u001B[m"

    const text = summarize(
      [
        row({
          id: "r-hook",
          workflow: "Review",
          status: "failed",
          input: '{"owner":"sth","repo":"sth-life"}',
          error: [
            `push 1 failed: exit 1: ${banner}`,
            "\u2502 lefthook v2.2.2 hook: pre-push \u2502",
            "\u2570\u2500\u2500\u2500\u256F",
            "framework:lint | Found 0 warnings and 0 errors.",
            "\u2713 explains sign up and log in failed attempts",
            "habits:test-server | ERROR (#3): Error [AssertionError]: expected 'ward: CONNECT only' to equal 'ok'",
            "error: failed to push some refs"
          ].join("\n")
        })
      ],
      console
    )

    expect(text).toContain(
      "- Review sth/sth-life: push 1 failed: exit 1: habits:test-server | ERROR (#3): Error [AssertionError]: expected 'ward: CONNECT only' to equal 'ok' <https://tether.example/console/runs/r-hook>"
    )
  })
})

const repo = runsRepo.pipe(Layer.provide([BunServices.layer, BunCrypto.layer]))

const quietChat = Layer.succeed(
  Chat,
  Chat.of({
    config: {
      slack: { api: "", bot: Option.none(), app: Option.none() },
      discord: { api: "", token: Option.none(), gateway: Option.none() },
      intercom: { api: "", token: Option.none() }
    },
    post: () => Effect.die("the summary has no chat place"),
    acknowledge: () => Effect.void,
    slackSocketUrl: Effect.die("no Slack")
  })
)

describe("targetOf", () => {
  it("names a repo given as a clone URL, as inspect runs record it", () => {
    expect(targetOf(row({ input: '{"repo":"https://gitea.sthloc.vip/sth/shop.git"}' }))).toBe(
      " gitea.sthloc.vip/sth/shop"
    )
  })
})

describe("sendSummary", () => {
  it.live("posts the summary to the rooms too, with plain links and one key per day", () =>
    Effect.gen(function* () {
      const posts = yield* Ref.make<ReadonlyArray<RoomMessage>>([])
      const rooms = Layer.succeed(Rooms, Rooms.of({ post: (message) => Ref.update(posts, (all) => [...all, message]) }))

      yield* sendSummary({
        place: Option.none(),
        rooms: Option.some(RoomChannel.make("homelab")),
        cron: "0 8 * * *",
        timeZone: TimeZone.make("UTC"),
        console
      }).pipe(Effect.provide([quietChat, rooms, repo]))
      const [post] = yield* Ref.get(posts)
      const now = yield* DateTime.now
      const today = DateTime.formatIsoDateUtc(now)

      expect(post?.channel).toBe("homelab")
      expect(post?.key).toBe(`tether:summary:${today}`)
      expect(post?.text).toMatch(/^\*\*tether, the last 24 hours\*\*\n/)
      expect(post?.text).not.toMatch(/<https?:/)
    })
  )

  it("turns Discord's bracketed links into plain ones for the rooms", () => {
    expect(forRooms("- Review: failed <https://tether.example/console/runs/r-1>")).toBe(
      "- Review: failed https://tether.example/console/runs/r-1"
    )
  })
})
