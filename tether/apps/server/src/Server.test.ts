import { TimeZone } from "./Cron.ts"
import { describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Random, Ref, Schedule, Schema, String } from "effect"
import { Rooms } from "./Rooms.ts"
import { Hex } from "effect/encoding"
import { RunsRepo } from "./RunsRepo.ts"
import { NightlyReviews, startReviews } from "./Nightly.ts"
import { sendSummary } from "./Morning.ts"
import { mostWaits } from "./Steps.ts"
import { cancelRun } from "./Cancel.ts"
import { GiteaWatch } from "./Watch.ts"
import { IssueWatch } from "./Issues.ts"
import { tether, tetherWith } from "./testing.fixtures.ts"

type Harness = Effect.Success<typeof tether>

type Detail = {
  readonly run: {
    readonly id: string
    readonly workflow: string
    readonly status: string
    readonly output: string | null
    readonly error: string | null
  }
  readonly steps: ReadonlyArray<{ readonly name: string; readonly status: string; readonly detail: string }>
  readonly events: ReadonlyArray<{ readonly kind: string; readonly detail: string }>
}

const eventually = <A>(check: Effect.Effect<A>, done: (value: A) => boolean) =>
  check.pipe(
    Effect.filterOrFail(done, () => "not yet"),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
    Effect.orDie
  )

const runIdIn = (answer: string): string => /([0-9a-f]{32})/.exec(answer)?.[1] ?? ""

const detail = (harness: Harness, id: string) =>
  Effect.map(harness.tether("GET", `/console/api/runs/${id}`), (response): Detail | null => response.json)

const ended = (found: Detail | null): found is Detail => found !== null && found.run.status !== "running"

const finished = (harness: Harness, id: string) =>
  detail(harness, id).pipe(
    Effect.filterOrFail(ended, () => "not yet"),
    Effect.retry({ schedule: Schedule.spaced("100 millis"), times: 100 }),
    Effect.orDie
  )

const waiting = (harness: Harness, id: string) =>
  eventually(detail(harness, id), (found) => found?.events.some((event) => event.kind === "listening") === true)

const bearer = { authorization: "Bearer s3cret" }

const outputOf = (run: Detail) =>
  Schema.decodeEffect(Schema.fromJsonString(Schema.Any))(run.run.output ?? "null").pipe(Effect.orDie)

const nonce = Effect.map(Random.nextIntBetween(0, 1_000_000_000), (value) => `${value}`)

const heard = [
  "on src/a.ts line 3: rename this",
  "on src/b.ts: and this",
  "REQUEST_CHANGES: two things",
  "alice: one more thing"
]

const encoder = new TextEncoder()

const sign = Effect.fnUntraced(function* (body: string) {
  const key = yield* Effect.promise(() =>
    crypto.subtle.importKey("raw", encoder.encode("s3cret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  )

  const signed = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encoder.encode(body)))

  return `sha256=${Hex.encode(new Uint8Array(signed))}`
})

const has = (part: string) => (text: string) => String.includes(part)(text)

const night =
  (day: string) =>
  <A extends { readonly input: string }>(runs: ReadonlyArray<A>) =>
    runs.filter((found) => has(day)(found.input))

describe("tether against the fake world", () => {
  it.live("triages a Jira issue: reproduces, fixes, labels and comments the patch", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const filed = (yield* harness.world("POST", "/scenarios/jira-issue", {})).json
      const run = yield* finished(harness, runIdIn(filed.tether))
      const issue = (yield* harness.world("GET", `/jira/rest/api/3/issue/${filed.key}`)).json
      const commands = yield* Ref.get(harness.recorded.commands)

      expect(run.run.status).toBe("done")
      expect(issue.fields.priority.name).toBe("High")
      expect(issue.fields.labels).toEqual(expect.arrayContaining(["bug", "pricing", "reproduced", "fix-ready"]))
      expect(commands.some(has("git diff --cached"))).toBe(true)
      expect(commands.filter(has("bun test"))).toEqual([expect.stringMatching(/^set -o pipefail; /)])
      expect(run.events.map((event) => event.kind)).toEqual(expect.arrayContaining(["started", "agent", "finished"]))
    }).pipe(Effect.scoped)
  )

  it.live("leaves an issue it could not fix without fix-ready, and needs no clone when the issue names no repo", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const filed = (yield* harness.world("POST", "/scenarios/jira-issue", {
        summary: "Totals look odd",
        description: "unfixable, no repository given"
      })).json

      const run = yield* finished(harness, runIdIn(filed.tether))
      const issue = (yield* harness.world("GET", `/jira/rest/api/3/issue/${filed.key}`)).json

      expect(run.run.status).toBe("done")
      expect(issue.fields.labels).not.toContain("fix-ready")
      expect(run.steps.map((step) => step.name)).not.toContain("clone")
    }).pipe(Effect.scoped)
  )

  it.live("records a failed run and closes its box when the agent fails", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const filed = (yield* harness.world("POST", "/scenarios/jira-issue", { description: "agent breaks" })).json
      const run = yield* finished(harness, runIdIn(filed.tether))
      const boxes = yield* Ref.get(harness.recorded.boxes)

      expect(run.run.status).toBe("failed")
      expect(run.run.error).toContain("model_not_found")
      expect(run.steps.find((step) => step.name === "agent")?.status).toBe("failed")
      expect(boxes.some(has("close"))).toBe(true)
    }).pipe(Effect.scoped)
  )

  it.live("labels a GitHub pull request from a signed webhook, keeping only labels the repo has", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const opened = (yield* harness.world("POST", "/scenarios/github-pr", { branch: "docs/usage" })).json
      const run = yield* finished(harness, runIdIn(opened.tether))
      const pull = (yield* harness.world("GET", `/github/repos/acme/shop/pulls/${opened.number}`)).json
      const comments = (yield* harness.world("GET", `/github/repos/acme/shop/issues/${opened.number}/comments`)).json

      expect(run.run.workflow).toBe("Label")
      expect(pull.labels.map((label: { name: string }) => label.name)).toEqual(["bug", "risky"])
      expect(comments[0].body).toContain("money maths changed")
    }).pipe(Effect.scoped)
  )

  it.live("refuses unsigned and unknown hooks, and ignores events it does not act on", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const unsigned = yield* harness.tether(
        "POST",
        "/hooks/github",
        { action: "opened" },
        { "x-hub-signature-256": "sha256=0" }
      )

      const wrongSecret = yield* harness.tether(
        "POST",
        "/hooks/slack",
        { type: "event_callback" },
        { authorization: "Bearer nope" }
      )

      const unreadable = yield* harness.tether("POST", "/hooks/jira", { nope: true }, bearer)
      const notPull = yield* harness.tether("POST", "/hooks/gitea", {}, { ...bearer, "x-gitea-event": "push" })

      const closedPull = yield* harness.tether(
        "POST",
        "/hooks/gitea",
        {
          action: "closed",
          number: 1,
          pull_request: { head: { sha: "abc" } },
          repository: { name: "shop", owner: { login: "acme" } }
        },
        { ...bearer, "x-gitea-event": "pull_request" }
      )

      const challenge = yield* harness.tether(
        "POST",
        "/hooks/slack",
        { type: "url_verification", challenge: "c-1" },
        bearer
      )

      const emptyChallenge = yield* harness.tether("POST", "/hooks/slack", { type: "url_verification" }, bearer)
      const noEvent = yield* harness.tether("POST", "/hooks/slack", { type: "event_callback" }, bearer)

      const reaction = yield* harness.tether(
        "POST",
        "/hooks/slack",
        { type: "event_callback", event: { type: "reaction_added", text: "", channel: "C0ENG", ts: "1" } },
        bearer
      )

      const discordTyping = yield* harness.tether(
        "POST",
        "/hooks/discord",
        { t: "TYPING_START", d: { id: "1", channel_id: "4242", content: "" } },
        bearer
      )

      const jiraUpdate = yield* harness.tether(
        "POST",
        "/hooks/jira",
        { webhookEvent: "jira:issue_updated", issue: { key: "SHOP-1" } },
        bearer
      )

      const intercomClosed = yield* harness.tether(
        "POST",
        "/hooks/intercom",
        {
          topic: "conversation.admin.closed",
          data: { item: { id: "1", source: { body: "", author: { name: "x" } } } }
        },
        bearer
      )

      const health = yield* harness.tether("GET", "/health")

      expect([unsigned.status, wrongSecret.status, unreadable.status]).toEqual([401, 401, 400])
      expect(unreadable.text).toContain("unreadable event")
      expect(notPull.text).toBe("ignored: not a pull request event")
      expect(closedPull.text).toBe("ignored: closed")
      expect([challenge.text, emptyChallenge.text, noEvent.text]).toEqual(["c-1", "", "ignored: no event"])
      expect([reaction.text, discordTyping.text]).toEqual(["ignored: reaction_added", "ignored: TYPING_START"])
      expect([jiraUpdate.text, intercomClosed.text]).toEqual([
        "ignored: jira:issue_updated",
        "ignored: conversation.admin.closed"
      ])
      expect(health.text).toBe("ok")
    }).pipe(Effect.scoped)
  )

  it.live("labels a Gitea pull request from a Gitea webhook and ignores GitHub events that are not pull requests", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const opened = (yield* harness.world("POST", "/github/repos/acme/shop/pulls", {
        head: "x",
        base: "main",
        title: "Add tests",
        body: ""
      })).json

      const started = yield* harness.tether(
        "POST",
        "/hooks/gitea",
        {
          action: "opened",
          number: opened.number,
          pull_request: { head: { sha: "abc" } },
          repository: { name: "shop", owner: { login: "acme" } }
        },
        { ...bearer, "x-gitea-event": "pull_request" }
      )

      const run = yield* finished(harness, runIdIn(started.text))

      expect(run.run.status).toBe("done")
      expect(run.steps.find((step) => step.name === "apply labels")?.detail).toBe("bug, risky")
    }).pipe(Effect.scoped)
  )

  it.live("holds a Slack thread with an engineer: answers, takes a reply, checks in, then lets it go", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: "<@U0TETHER> why is February wrong?"
      })).json

      const id = runIdIn(asked.tether)
      yield* waiting(harness, id)
      yield* harness.world("POST", "/scenarios/slack-reply", { channel: "C0ENG", text: "and for March?" })
      const run = yield* finished(harness, id)
      const prompts = yield* Ref.get(harness.recorded.prompts)
      const slack = (yield* harness.world("GET", "/state")).json.slack

      expect(run.run.status).toBe("done")
      expect(run.run.output).toContain("no reply after the last check-in")
      expect(prompts.map((prompt) => prompt.prompt)).toEqual(
        expect.arrayContaining(["why is February wrong?", "sam: and for March?"])
      )
      expect(prompts.every((prompt) => prompt.conversation === id)).toBe(true)
      expect(slack.filter((message: { author: string }) => message.author === "tether").length).toBeGreaterThanOrEqual(
        3
      )
      expect(run.events.map((event) => event.kind)).toEqual(
        expect.arrayContaining(["listening", "waiting", "message", "woke"])
      )
    }).pipe(Effect.scoped)
  )

  it.live(
    "cancels a waiting run: it ends as cancelled with the reason and its box removed, and runs on no further",
    () =>
      Effect.gen(function* () {
        const harness = yield* tether

        const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
          channel: "C0ENG",
          text: "<@U0TETHER> why is February wrong?"
        })).json

        const id = runIdIn(asked.tether)
        yield* waiting(harness, id)

        const cancelled = yield* cancelRun({ runId: id, reason: "the question was answered elsewhere" }).pipe(
          Effect.provide(harness.context)
        )

        const run = yield* finished(harness, id)
        const promptsAtCancel = (yield* Ref.get(harness.recorded.prompts)).length
        yield* Effect.sleep("1500 millis")
        const promptsLater = (yield* Ref.get(harness.recorded.prompts)).length
        const boxes = yield* Ref.get(harness.recorded.boxes)

        const again = yield* Effect.flip(
          cancelRun({ runId: id, reason: "twice" }).pipe(Effect.provide(harness.context))
        )

        expect(cancelled).toEqual({ runId: id, workflow: "Thread" })
        expect(run.run.status).toBe("cancelled")
        expect(run.events).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: "cancelling", detail: "the question was answered elsewhere" }),
            expect.objectContaining({ kind: "cancelled", detail: "the run was cancelled" })
          ])
        )
        expect(boxes.some(has(`close tether-${String.substring(0, 12)(id)}`))).toBe(true)
        expect(again.message).toBe(`cancel failed: run ${id} has already ended: cancelled`)
        expect(promptsLater).toBe(promptsAtCancel)
      }).pipe(Effect.scoped)
  )

  it.live("cancels a run while it is working, not waiting, so it does not finish its work", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: "<@U0TETHER> why is February wrong?"
      })).json

      const id = runIdIn(asked.tether)
      yield* eventually(detail(harness, id), (found) => found?.events.some((event) => event.kind === "woke") === true)
      const cancelled = yield* cancelRun({ runId: id, reason: "nobody needs it" }).pipe(Effect.provide(harness.context))
      const run = yield* finished(harness, id)

      expect(cancelled).toEqual({ runId: id, workflow: "Thread" })
      expect(run.run.status).toBe("cancelled")
      expect(run.events.map((event) => event.kind)).not.toContain("finished")
    }).pipe(Effect.scoped)
  )

  it.live("takes two cancels of one waiting run at once, interrupting it once, and both see it cancelled", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: "<@U0TETHER> why is February wrong?"
      })).json

      const id = runIdIn(asked.tether)
      yield* waiting(harness, id)
      const cancel = cancelRun({ runId: id, reason: "nobody needs it" }).pipe(Effect.provide(harness.context))
      const both = yield* Effect.all([cancel, cancel], { concurrency: 2 })
      const run = yield* finished(harness, id)

      expect(both).toEqual([
        { runId: id, workflow: "Thread" },
        { runId: id, workflow: "Thread" }
      ])
      expect(run.run.status).toBe("cancelled")
      expect(run.events.filter((event) => event.kind === "cancelling")).toHaveLength(1)
    }).pipe(Effect.scoped)
  )

  it.live("cancels a run by the id tether just answered with, before the run has started working", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: "<@U0TETHER> why is February wrong?"
      })).json

      const id = runIdIn(asked.tether)
      const cancelled = yield* cancelRun({ runId: id, reason: "sent by mistake" }).pipe(Effect.provide(harness.context))
      const run = yield* finished(harness, id)

      expect(cancelled).toEqual({ runId: id, workflow: "Thread" })
      expect(run.run.status).toBe("cancelled")
    }).pipe(Effect.scoped)
  )

  it.live("refuses to cancel a run it does not know", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const nobody = "00000000000000000000000000000000"

      const unknown = yield* Effect.flip(
        cancelRun({ runId: nobody, reason: "gone" }).pipe(Effect.provide(harness.context))
      )

      expect(unknown.message).toBe(`cancel failed: there is no run ${nobody}`)
    }).pipe(Effect.scoped)
  )

  it.live("gives each Slack channel its persona: the product manager and support get the help center too", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const product = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0PROD",
        text: "how is proration worked out?"
      })).json

      const support = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0SUP",
        text: "customer asks about refunds"
      })).json

      const stranger = (yield* harness.world("POST", "/scenarios/slack-mention", { channel: "C0NEW", text: "hi" })).json
      yield* Effect.forEach([product, support, stranger], (asked) => waiting(harness, runIdIn(asked.tether)))
      const prompts = yield* Ref.get(harness.recorded.prompts)

      expect(prompts.find((prompt) => prompt.prompt === "how is proration worked out?")?.tools).toBe("box+knowledge")
      expect(prompts.find((prompt) => prompt.prompt === "customer asks about refunds")?.tools).toBe("box+knowledge")
      expect(prompts.find((prompt) => prompt.prompt === "hi")?.tools).toBe("box")
    }).pipe(Effect.scoped)
  )

  it.live("answers a Discord message and its reply in the same conversation", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const asked = (yield* harness.world("POST", "/scenarios/discord-mention", {
        text: "<@123> how do coupons stack?"
      })).json

      const id = runIdIn(asked.tether)
      yield* waiting(harness, id)
      yield* harness.world("POST", "/scenarios/discord-reply", { text: "and with tax?" })
      yield* harness.tether(
        "POST",
        "/hooks/discord",
        {
          t: "MESSAGE_CREATE",
          d: { id: "9", channel_id: "4242", content: "anyone?", message_reference: { message_id: asked.id } }
        },
        bearer
      )
      const run = yield* finished(harness, id)
      const prompts = yield* Ref.get(harness.recorded.prompts)

      expect(run.run.status).toBe("done")
      expect(prompts.map((prompt) => prompt.prompt)).toEqual(expect.arrayContaining(["how do coupons stack?"]))
      expect(prompts.some((prompt) => has("and with tax?")(prompt.prompt))).toBe(true)
    }).pipe(Effect.scoped)
  )

  it.live("lets Wendy answer an Intercom customer from the help center only, and hears the customer's reply", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const started = (yield* harness.world("POST", "/scenarios/intercom-conversation", {})).json
      const id = runIdIn(started.tether)
      yield* waiting(harness, id)
      yield* harness.world("POST", "/scenarios/intercom-reply", { text: "thanks, and a downgrade?" })
      const run = yield* finished(harness, id)
      const prompts = yield* Ref.get(harness.recorded.prompts)
      const conversation = (yield* harness.world("GET", "/state")).json.conversations.at(-1)
      const boxes = yield* Ref.get(harness.recorded.boxes)

      expect(run.run.status).toBe("done")
      expect(prompts.every((prompt) => prompt.tools === "knowledge")).toBe(true)
      expect(conversation.parts.some((part: { author: string }) => part.author === "tether")).toBe(true)
      expect(boxes).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.live("delivers a message sent before the thread listens on the next turn, and drops a repeated delivery", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", { channel: "C0ENG", text: "first" })).json
      const id = runIdIn(asked.tether)
      const repo = Context.get(harness.context, RunsRepo)
      const fresh = yield* repo.deliver(id, "early note", "slack early")
      const repeated = yield* repo.deliver(id, "early note", "slack early")
      const run = yield* finished(harness, id)
      const prompts = yield* Ref.get(harness.recorded.prompts)

      expect([fresh, repeated]).toEqual([true, false])
      expect(run.run.status).toBe("done")
      expect(prompts.map((prompt) => prompt.prompt)).toContain("early note")
    }).pipe(Effect.scoped)
  )

  it.live("reminds the reviewer on a change nobody reviews, then lets it go", () =>
    Effect.gen(function* () {
      const harness = yield* tether

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: "make a PR: tidy"
      })).json

      const run = yield* finished(harness, runIdIn(asked.tether))
      const pull = (yield* outputOf(run)).pull
      const comments = (yield* harness.world("GET", `/github/repos/acme/shop/issues/${pull}/comments`)).json

      expect(run.run.output).toContain("nobody reviewed it")
      expect(comments.some((comment: { body: string }) => has("Still here")(comment.body))).toBe(true)
      expect(run.events.map((event) => event.kind)).toEqual(expect.arrayContaining(["pull request", "woke"]))
    }).pipe(Effect.scoped)
  )

  it.live("works a change through review: opens a PR, takes a review comment, and stops when merged", () =>
    Effect.gen(function* () {
      const harness = yield* tetherWith({ reviewReminderSeconds: 60 })

      const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
        channel: "C0ENG",
        text: "make a PR: prorate by real days"
      })).json

      const id = runIdIn(asked.tether)
      yield* waiting(harness, id)
      const pulls = (yield* harness.world("GET", "/github/repos/acme/shop/pulls")).json
      const pull = pulls.find((found: { body: string }) => has(id)(found.body))
      yield* harness.world("POST", `/github/repos/acme/shop/issues/${pull.number}/comments`, {
        body: "please add a test for leap years"
      })
      yield* Effect.provide(
        Effect.gen(function* () {
          yield* eventually(
            detail(harness, id),
            (found) => found?.steps.some((step) => step.name === "agent 2") ?? false
          )
          yield* harness.world("POST", "/scenarios/merge-pr", { number: pull.number })

          return yield* finished(harness, id)
        }),
        GiteaWatch({
          repos: [{ owner: "acme", repo: "shop" }],
          model: "gpt-6-sol",
          reviewSeconds: 60,
          every: "200 millis"
        }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
      )
      const run = yield* finished(harness, id)
      const comments = (yield* harness.world("GET", `/github/repos/acme/shop/issues/${pull.number}/comments`)).json

      expect(run.run.status).toBe("done")
      expect(run.run.output).toContain("merged")
      expect(pull.title).toBe("Prorate using real days")
      expect(comments.some((comment: { body: string }) => has("leap years")(comment.body))).toBe(true)
      expect(run.steps.map((step) => step.name)).toContain("agent 2")
    }).pipe(Effect.scoped)
  )

  it.live(
    "labels pull requests tether did not open, starts a change when someone asks @tether-bot on one, and ignores the rest",
    () =>
      Effect.gen(function* () {
        const harness = yield* tether

        const opened = (yield* harness.world("POST", "/github/repos/acme/shop/pulls", {
          head: "y",
          base: "main",
          title: "Fix typo",
          body: ""
        })).json

        const other = (yield* harness.world("POST", "/github/repos/acme/shop/pulls", {
          head: "z",
          base: "main",
          title: "Old",
          body: ""
        })).json

        yield* harness.world("POST", "/scenarios/merge-pr", { number: other.number })
        const comments = `/github/repos/acme/shop/issues/${opened.number}/comments`
        yield* harness.world("POST", comments, { body: "looks fine to me" })
        yield* harness.world("POST", comments, { body: "@tether-bot add a test for the empty cart" })
        const askedHere = has(`asked on pull request #${opened.number}`)

        const seen = yield* Effect.provide(
          Effect.all({
            labelled: eventually(
              Effect.map(
                harness.world("GET", `/github/repos/acme/shop/pulls/${opened.number}`),
                (response) => response.json
              ),
              (pull) => pull.labels.length > 0
            ),
            pulls: eventually(
              Effect.map(harness.world("GET", "/github/repos/acme/shop/pulls?state=all"), (response) => response.json),
              (pulls) => pulls.some((pull: { body: string | null }) => askedHere(pull.body ?? ""))
            )
          }),
          GiteaWatch({
            repos: [{ owner: "acme", repo: "shop" }],
            model: "gpt-6-sol",
            reviewSeconds: 60,
            every: "200 millis"
          }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
        )

        const prompts = yield* Ref.get(harness.recorded.prompts)

        expect(seen.labelled.labels.map((label: { name: string }) => label.name)).toEqual(["bug", "risky"])
        expect(seen.pulls.filter((pull: { body: string | null }) => askedHere(pull.body ?? ""))).toHaveLength(1)
        expect(prompts.some((prompt) => has("add a test for the empty cart")(prompt.prompt))).toBe(true)
        expect(prompts.some((prompt) => has("looks fine to me")(prompt.prompt))).toBe(false)
      }).pipe(Effect.scoped)
  )

  it.live(
    "reviews a repo's architecture nightly: runs the checks, waits out two token limits, opens a PR and stops when merged",
    () =>
      Effect.gen(function* () {
        const name = `shop-${yield* nonce}`
        const harness = yield* tetherWith({}, [name])

        const nightly = {
          repos: [{ owner: "acme", repo: name }],
          model: "rationed",
          cron: "0 2 * * *",
          timeZone: TimeZone.make("America/Toronto"),
          checkInSeconds: 60,
          checkIns: 1
        }

        const unfinished = Effect.provide(
          Effect.orDie(
            Effect.gen(function* () {
              return yield* (yield* RunsRepo).unfinished("Review")
            })
          ),
          harness.context
        )

        const day = yield* nonce
        yield* Effect.provide(startReviews(nightly, day), harness.context)

        const ours = <A extends { readonly input: string }>(runs: ReadonlyArray<A>) =>
          runs.filter((found) => has(day)(found.input))

        const live = yield* eventually(unfinished, (runs) => ours(runs).length > 0)
        const [started] = ours(live)
        const id = started?.id ?? ""
        yield* waiting(harness, id)
        yield* Effect.provide(startReviews(nightly, day), harness.context)
        const stillOne = yield* unfinished
        const pulls = (yield* harness.world("GET", `/github/repos/acme/${name}/pulls`)).json
        const pull = pulls.find((found: { body: string }) => has(id)(found.body))

        const run = yield* Effect.provide(
          Effect.andThen(harness.world("POST", "/scenarios/merge-pr", { number: pull.number }), finished(harness, id)),
          GiteaWatch({
            repos: [{ owner: "acme", repo: name }],
            model: "gpt-6-sol",
            reviewSeconds: 60,
            every: "200 millis"
          }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
        )

        const prompts = yield* Ref.get(harness.recorded.prompts)
        const kinds = run.events.map((event) => event.kind)

        expect(ours(stillOne)).toHaveLength(1)
        expect(run.run.output).toContain("merged")
        expect(run.steps.map((step) => step.name)).toEqual(
          expect.arrayContaining([
            "install",
            "typecheck and lint",
            "fast tests",
            "seal box 1",
            "agent 1",
            "agent 1 after wait 2",
            "unseal box 1",
            "push 1"
          ])
        )
        expect(kinds.filter((kind) => kind === "out of tokens")).toHaveLength(2)
        expect(kinds.filter((kind) => kind === "woke").length).toBeGreaterThanOrEqual(2)
        expect(prompts.some((prompt) => has("tether ran the checks")(prompt.prompt))).toBe(true)
        expect(prompts.some((prompt) => has("Carry on with the same task")(prompt.prompt))).toBe(true)
        expect(pull.body).toContain(`Nightly architecture review of acme/${name}`)
        const order = run.steps.map((step) => step.name)
        expect(order.indexOf("seal box 1")).toBeLessThan(order.indexOf("agent 1"))
        expect(order.indexOf("unseal box 1")).toBeLessThan(order.indexOf("push 1"))
        expect(prompts.find((prompt) => has("tether ran the checks")(prompt.prompt))?.tools).toContain("read_web_page")
      }).pipe(Effect.scoped)
  )

  it.live("a new night's review closes last night's unreviewed pull request and starts its own", () =>
    Effect.gen(function* () {
      const name = `shop-${yield* nonce}`
      const harness = yield* tetherWith({}, [name])

      const nightly = {
        repos: [{ owner: "acme", repo: name }],
        model: "gpt-6-sol",
        cron: "0 2 * * *",
        timeZone: TimeZone.make("UTC"),
        checkInSeconds: 3600,
        checkIns: 3
      }

      const unfinished = Effect.provide(
        Effect.orDie(
          Effect.gen(function* () {
            return yield* (yield* RunsRepo).unfinished("Review")
          })
        ),
        harness.context
      )

      const monday = yield* nonce
      const tuesday = yield* nonce
      yield* Effect.provide(startReviews(nightly, monday), harness.context)
      const first = yield* eventually(unfinished, (runs) => night(monday)(runs).length > 0)
      const mondayId = night(monday)(first)[0]?.id ?? ""
      yield* waiting(harness, mondayId)

      yield* Effect.provide(startReviews(nightly, tuesday), harness.context)
      const second = yield* eventually(unfinished, (runs) => night(tuesday)(runs).length > 0)
      const pulls = (yield* harness.world("GET", `/github/repos/acme/${name}/pulls?state=all`)).json
      const mondays = pulls.find((found: { body: string }) => has(mondayId)(found.body))

      expect(night(tuesday)(second)).toHaveLength(1)
      expect(mondays.state).toBe("closed")
    }).pipe(Effect.scoped)
  )

  const codexReview = Effect.fnUntraced(function* (name: string, sha: string) {
    const harness = yield* tetherWith({}, [name])
    yield* harness.world("POST", "/scenarios/push", { owner: "acme", repo: name, sha })

    const runs = yield* Effect.provide(
      eventually(
        Effect.map(harness.tether("GET", `/console/api/runs?q=${sha}`), (response) => response.json),
        (found) => Array.isArray(found) && found.length > 0
      ),
      GiteaWatch({
        repos: [],
        model: "gpt-6-sol",
        reviewSeconds: 60,
        every: "200 millis",
        codex: {
          repos: [{ owner: "acme", repo: name }],
          source: { owner: "sth", repo: "engineering-codex", ref: "main" },
          model: "gpt-6-astra",
          console: "https://tether.example"
        }
      }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
    )

    const run = yield* finished(harness, runs[0].id)
    const state = (yield* harness.world("GET", "/state")).json
    const repo = state.repos.find((found: { name: string }) => found.name === name)

    return { run, repo, prompts: yield* Ref.get(harness.recorded.prompts) }
  })

  it.live(
    "reviews a push to main against the Codex: fails the commit's codex check on a MUST, and opens one labelled issue citing rule IDs",
    () =>
      Effect.gen(function* () {
        const seed = yield* nonce
        const sha = String.padEnd(40, "c")(seed)
        const { run, repo, prompts } = yield* codexReview(`shop-${seed}`, sha)
        const states = repo.statuses.map((status: { state: string }) => status.state)
        const [issue] = repo.issues

        expect(run.run.status).toBe("done")
        expect(states).toEqual(["pending", "failure"])
        expect(repo.statuses[1]).toMatchObject({
          sha,
          context: "codex",
          description: "1 MUST, 5 SHOULD",
          target_url: `https://tether.example/console/runs/${run.run.id}`
        })
        expect(repo.issues).toHaveLength(1)
        expect(issue.body).toContain("> [!NOTE]\n> AI agent review, not yet read by Shane")
        expect(issue.body).toContain("**FAIL-1** `src/cart.ts:12`")
        expect(issue.body.match(/STRUCT-5/g)).toHaveLength(5)
        expect(run.steps.map((step) => step.name)).toEqual(
          expect.arrayContaining([
            "check out the change and the Codex",
            "write the change",
            "seal box",
            "agent",
            "report"
          ])
        )
        expect(prompts.some((prompt) => has("against the Codex")(prompt.prompt))).toBe(true)
      }).pipe(Effect.scoped)
  )

  it.live(
    "keeps one Codex issue per repo: a later review with findings comments on it instead of opening another",
    () =>
      Effect.gen(function* () {
        const name = `shop-${yield* nonce}`
        const harness = yield* tetherWith({}, [name])
        const seed = yield* nonce
        const first = String.padEnd(40, "e")(seed)
        const second = String.padEnd(40, "f")(seed)

        const watch = GiteaWatch({
          repos: [],
          model: "gpt-6-sol",
          reviewSeconds: 60,
          every: "200 millis",
          codex: {
            repos: [{ owner: "acme", repo: name }],
            source: { owner: "sth", repo: "engineering-codex", ref: "main" },
            model: "gpt-6-astra",
            console: "https://tether.example"
          }
        }).pipe(Layer.provide(Layer.succeedContext(harness.context)))

        const reviewed = (sha: string) =>
          eventually(
            Effect.map(harness.tether("GET", `/console/api/runs?q=${sha}`), (response) => response.json),
            (found) => Array.isArray(found) && found.some((run: { status: string }) => run.status !== "running")
          )

        yield* Effect.provide(
          Effect.gen(function* () {
            yield* harness.world("POST", "/scenarios/push", { owner: "acme", repo: name, sha: first })
            yield* reviewed(first)
            yield* harness.world("POST", "/scenarios/push", { owner: "acme", repo: name, sha: second })
            yield* reviewed(second)
          }),
          watch
        )
        const state = (yield* harness.world("GET", "/state")).json
        const repo = state.repos.find((found: { name: string }) => found.name === name)

        expect(repo.issues).toHaveLength(1)
        expect(repo.issues[0].title).toBe("Codex findings on main")
        expect(repo.issues[0].comments).toHaveLength(1)
        expect(repo.issues[0].comments[0]).toContain(String.slice(0, 7)(second))
      }).pipe(Effect.scoped)
  )

  it.live("passes a clean push's codex check and opens no issue", () =>
    Effect.gen(function* () {
      const seed = yield* nonce
      const sha = String.padEnd(40, "d")(seed)
      const { run, repo } = yield* codexReview(`tidy-${seed}`, sha)

      expect(run.run.status).toBe("done")
      expect(repo.statuses.map((status: { state: string }) => status.state)).toEqual(["pending", "success"])
      expect(repo.statuses[1].description).toBe("no Codex findings")
      expect(repo.issues ?? []).toEqual([])
    }).pipe(Effect.scoped)
  )

  it.live("posts the morning summary to its channel, not as a reply", () =>
    Effect.gen(function* () {
      const harness = yield* tetherWith({}, [])
      const channel = `summary-${yield* nonce}`
      yield* Effect.provide(
        sendSummary({
          place: Option.some({ platform: "discord", channel, thread: "" }),
          rooms: Option.none(),
          cron: "0 8 * * *",
          timeZone: TimeZone.make("UTC"),
          console: "https://tether.example"
        }).pipe(Effect.provide(Rooms.none)),
        harness.context
      )
      const state = (yield* harness.world("GET", "/state")).json
      const posted = state.discord.filter((message: { channel: string }) => message.channel === channel)

      expect(posted).toHaveLength(1)
      expect(posted[0].thread).toBeUndefined()
      expect(posted[0].text).toMatch(/^\*\*tether, the last 24 hours\*\*\n/)
    }).pipe(Effect.scoped)
  )

  const triageIssue = Effect.fnUntraced(function* (issue: { readonly title: string; readonly author: string }) {
    const name = `shop-${yield* nonce}`
    const harness = yield* tetherWith({}, [name])

    const opened = yield* harness.world("POST", "/scenarios/github-issue", {
      owner: "acme",
      repo: name,
      title: issue.title,
      body: "Found while reading the docs.",
      author: issue.author,
      labels: []
    })

    const number = opened.json.number

    const runs = yield* Effect.provide(
      eventually(
        Effect.map(harness.tether("GET", `/console/api/runs?q=${name}`), (response) => response.json),
        (found) => Array.isArray(found) && found.some((run: { workflow: string }) => run.workflow === "IssueTriage")
      ),
      IssueWatch({
        repos: Effect.succeed([{ owner: "acme", repo: name }]),
        model: "gpt-6-luna",
        changeModel: "gpt-6-sol",
        console: "https://tether.example",
        every: "200 millis",
        checkInSeconds: 3600,
        checkIns: 1
      }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
    )

    const triaged = runs.find((run: { workflow: string }) => run.workflow === "IssueTriage")
    const run = yield* finished(harness, triaged.id)
    const state = (yield* harness.world("GET", "/state")).json
    const repo = state.repos.find((found: { name: string }) => found.name === name)
    const found = repo.issues.find((candidate: { number: number }) => candidate.number === number)
    const prompts = yield* Ref.get(harness.recorded.prompts)
    const all = (yield* harness.tether("GET", `/console/api/runs?q=${name}`)).json

    return { run, issue: found, prompts, all, number, name }
  })

  it.live(
    "turns the owner's trivial GitHub issue into a fix: a labelled note on the issue and a Change run that closes it",
    () =>
      Effect.gen(function* () {
        const { run, issue, all, number, name } = yield* triageIssue({ title: "README typo: recieve", author: "acme" })
        const change = all.find((found: { workflow: string }) => found.workflow === "Change")

        expect(run.run.error).toBeNull()
        expect(run.run.output).toContain("fixing")
        expect(issue.comments[0]).toContain("> [!NOTE]\n> AI agent review, not yet read by Shane")
        expect(issue.comments[0]).toContain("opening a pull request")
        expect(change).toBeDefined()
        expect(change.input).toContain(`Fixes #${number}`)
        expect(change.input).toContain(`fix:issue:github:acme/${name}#${number}`)
      }).pipe(Effect.scoped)
  )

  it.live("leaves a stranger's issue for a person: a label, no agent, no comment", () =>
    Effect.gen(function* () {
      const { run, issue, prompts, name } = yield* triageIssue({ title: "README typo: recieve", author: "mallory" })

      expect(run.run.output).toContain("left for a person")
      expect(issue.labels).toEqual(["needs-triage"])
      expect(issue.comments ?? []).toEqual([])
      expect(prompts.some((prompt) => has(name)(prompt.prompt))).toBe(false)
    }).pipe(Effect.scoped)
  )

  it.live("explains why the owner's non-trivial issue is left for a person", () =>
    Effect.gen(function* () {
      const { run, issue, all } = yield* triageIssue({ title: "Rework how discounts stack", author: "acme" })

      expect(run.run.output).toContain("triaged")
      expect(issue.comments[0]).toContain("Not a trivial fix")
      expect(all.some((found: { workflow: string }) => found.workflow === "Change")).toBe(false)
    }).pipe(Effect.scoped)
  )

  it.live("fails a review that stays out of tokens through every wait", () =>
    Effect.gen(function* () {
      const name = `shop-${yield* nonce}`
      const harness = yield* tetherWith({}, [name])
      const suffix = yield* nonce
      yield* Effect.provide(
        startReviews(
          {
            repos: [{ owner: "acme", repo: name }],
            model: "starved",
            cron: "0 2 * * *",
            timeZone: TimeZone.make("UTC"),
            checkInSeconds: 60,
            checkIns: 1
          },
          suffix
        ),
        harness.context
      )

      const runs = yield* eventually(
        Effect.map(harness.tether("GET", `/console/api/runs?q=${name}`), (response) => response.json),
        (found) => Array.isArray(found) && found.length > 0
      )

      const run = yield* eventually(detail(harness, runs[0].id), ended)

      expect(run?.run.status).toBe("failed")
      expect(run?.run.error).toContain(`still out of tokens after ${mostWaits} waits`)
    }).pipe(Effect.scoped)
  )

  it.live("starts the nightly review on its cron", () =>
    Effect.gen(function* () {
      const name = `shop-${yield* nonce}`
      const harness = yield* tetherWith({}, [name])

      const runs = yield* Effect.provide(
        eventually(
          Effect.map(harness.tether("GET", `/console/api/runs?q=${name}`), (response) => response.json),
          (found) => Array.isArray(found) && found.length > 0
        ),
        NightlyReviews({
          repos: [{ owner: "acme", repo: name }],
          model: "gpt-6-astra",
          cron: "* * * * * *",
          timeZone: TimeZone.make("UTC"),
          checkInSeconds: 60,
          checkIns: 1
        }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
      )

      expect(runs[0].workflow).toBe("Review")
      expect(runs[0].trigger).toBe("review")
    }).pipe(Effect.scoped)
  )

  it.live("serves runs to the console: list, search, one run, and nothing for an unknown id", () =>
    Effect.gen(function* () {
      const harness = yield* tether
      const filed = (yield* harness.world("POST", "/scenarios/jira-issue", {})).json
      yield* finished(harness, runIdIn(filed.tether))
      const listed = (yield* harness.tether("GET", "/console/api/runs")).json
      const searched = (yield* harness.tether("GET", `/console/api/runs?q=${filed.key}`)).json
      const missing = (yield* harness.tether("GET", "/console/api/runs/nope")).json
      const page = yield* harness.tether("GET", "/console")
      const asset = yield* harness.tether("GET", "/console/assets/app.js")
      const sneaky = yield* harness.tether("GET", "/console/assets/..%2Fsecret")
      const root = yield* harness.tether("GET", "/")

      expect(listed.length).toBeGreaterThan(0)
      expect(searched.some((run: { id: string }) => run.id === runIdIn(filed.tether))).toBe(true)
      expect(missing).toBeNull()
      expect([page.status, asset.status, sneaky.status]).toEqual([500, 500, 404])
      expect(root.status).toBe(302)
    }).pipe(Effect.scoped)
  )

  it.live(
    "answers the rest of the hook cases: GitHub pushes, messages without a user, and channels it has no persona for",
    () =>
      Effect.gen(function* () {
        const harness = yield* tether
        const body = '{"ref":"refs/heads/main"}'

        const push = yield* harness.tether("POST", "/hooks/github", body, {
          "x-github-event": "push",
          "x-hub-signature-256": yield* sign(body)
        })

        const anonymous = yield* harness.tether(
          "POST",
          "/hooks/slack",
          {
            type: "event_callback",
            event: { type: "message", text: "late", channel: "C0ENG", ts: "5", thread_ts: "4" }
          },
          bearer
        )

        const anonymousChange = yield* harness.tether(
          "POST",
          "/hooks/slack",
          {
            type: "event_callback",
            event: { type: "app_mention", text: "make a PR: undecided", channel: "C0ENG", ts: yield* nonce }
          },
          bearer
        )

        const stranger = yield* harness.tether(
          "POST",
          "/hooks/discord",
          { t: "MESSAGE_CREATE", d: { id: yield* nonce, channel_id: "777", content: "hello" } },
          bearer
        )

        const change = yield* finished(harness, runIdIn(anonymousChange.text))
        const thread = yield* waiting(harness, runIdIn(stranger.text))

        expect(push.text).toBe("ignored: not a pull request event")
        expect(anonymous.text).toContain("delivered to run")
        expect(change.run.status).toBe("failed")
        expect(change.run.error).toContain("no usable decision")
        const output = yield* outputOf(change)
        expect(output).toBeNull()
        expect(thread?.run.workflow).toBe("Thread")
      }).pipe(Effect.scoped)
  )

  it.live(
    "fails a change for a product repo URL with no owner or name, and a triage for an issue Jira does not have",
    () =>
      Effect.gen(function* () {
        const harness = yield* tetherWith({ productRepo: "https://gitea.sthloc.vip" })

        const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
          channel: "C0ENG",
          text: "make a PR: anything"
        })).json

        const missing = yield* harness.tether(
          "POST",
          "/hooks/jira",
          { webhookEvent: "jira:issue_created", issue: { key: `NOPE-${yield* nonce}` } },
          bearer
        )

        const change = yield* finished(harness, runIdIn(asked.tether))
        const triage = yield* finished(harness, runIdIn(missing.text))

        expect(change.run.status).toBe("failed")
        expect(triage.run.error).toContain("Jira could not read")
      }).pipe(Effect.scoped)
  )

  it.live(
    "triages an issue it could not reproduce, whose fix left no diff, and refuses an agent that decided nothing",
    () =>
      Effect.gen(function* () {
        const harness = yield* tether

        const quiet = (yield* harness.world("POST", "/scenarios/jira-issue", { description: "unreproduced, no diff" }))
          .json

        const silent = (yield* harness.world("POST", "/scenarios/jira-issue", { description: "undecided" })).json
        const blank = (yield* harness.world("POST", "/scenarios/jira-issue", { description: "" })).json

        const failing = (yield* harness.world("POST", "/scenarios/jira-issue", {
          description: "still failing after the fix, see https://gitea.sthloc.vip/sth/acme-billing"
        })).json

        const quietRun = yield* finished(harness, runIdIn(quiet.tether))
        const silentRun = yield* finished(harness, runIdIn(silent.tether))
        const blankRun = yield* finished(harness, runIdIn(blank.tether))
        const failingRun = yield* finished(harness, runIdIn(failing.tether))
        const failingIssue = (yield* harness.world("GET", `/jira/rest/api/3/issue/${failing.key}`)).json
        const issue = (yield* harness.world("GET", `/jira/rest/api/3/issue/${quiet.key}`)).json

        expect(issue.fields.labels).not.toContain("reproduced")
        expect(issue.fields.comment.comments.at(-1).body).toContain("not reproduced")
        expect(issue.fields.comment.comments.at(-1).body).not.toContain("Proposed patch")
        expect(quietRun.run.status).toBe("done")
        expect(silentRun.run.error).toContain("no usable decision")
        expect(blankRun.run.status).toBe("done")
        expect(failingIssue.fields.comment.comments.at(-1).body).toContain("tests fail with it")
        expect(failingIssue.fields.labels).not.toContain("fix-ready")
        expect(failingRun.steps.find((step) => step.name === "run the tests on the patch")?.status).toBe("accepted")
      }).pipe(Effect.scoped)
  )

  it.live(
    "hears reviews with inline comments, picks up a review left before it listens, and stops when the PR is closed unmerged",
    () =>
      Effect.gen(function* () {
        const harness = yield* tetherWith({ reviewReminderSeconds: 60 })

        const asked = (yield* harness.world("POST", "/scenarios/slack-mention", {
          channel: "C0ENG",
          text: "make a PR: coupons"
        })).json

        const id = runIdIn(asked.tether)
        yield* Context.get(harness.context, RunsRepo).deliver(id, "alice: one more thing", `early ${id}`)
        yield* waiting(harness, id)

        const pull = (yield* harness.world("GET", "/github/repos/acme/shop/pulls")).json.find(
          (found: { body: string }) => has(id)(found.body)
        )

        yield* harness.world("POST", `/github/repos/acme/shop/pulls/${pull.number}/reviews`, {
          author: "qa-reviewer",
          body: "two things",
          event: "REQUEST_CHANGES",
          comments: [
            { path: "src/a.ts", position: 3, body: "rename this" },
            { path: "src/b.ts", position: null, body: "and this" },
            { path: "src/c.ts", body: "why?" }
          ]
        })
        yield* harness.world("POST", `/github/repos/acme/shop/pulls/${pull.number}/reviews`, {
          author: "qa-reviewer",
          event: "APPROVED"
        })
        yield* harness.world("POST", `/github/repos/acme/shop/pulls/${pull.number}/reviews`, {
          author: "qa-reviewer",
          body: "   ",
          event: "COMMENT"
        })

        const run = yield* Effect.provide(
          Effect.gen(function* () {
            yield* eventually(Ref.get(harness.recorded.prompts), (all) =>
              heard.every((part) => all.some((prompt) => has(part)(prompt.prompt)))
            )
            yield* harness.world("PATCH", `/github/repos/acme/shop/pulls/${pull.number}`, { state: "closed" })

            return yield* finished(harness, id)
          }),
          GiteaWatch({
            repos: [
              { owner: "acme", repo: "shop" },
              { owner: "acme", repo: "nope" }
            ],
            model: "gpt-6-sol",
            reviewSeconds: 60,
            every: "200 millis"
          }).pipe(Layer.provide(Layer.succeedContext(harness.context)))
        )

        const prompts = yield* Ref.get(harness.recorded.prompts)

        expect(run.run.output).toContain("closed without merging")
        expect(heard.every((part) => prompts.some((prompt) => has(part)(prompt.prompt)))).toBe(true)
      }).pipe(Effect.scoped)
  )
})
