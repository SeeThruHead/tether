import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Result, String } from "effect"
import { Digest } from "effect/crypto"
import { outOfTokens } from "../Agent.ts"
import { answerOf, argv, ClaudeSession, eventOf, eventsOf, sessionOf, sessionPath } from "./Claude.ts"

const fixture = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem

    return yield* fs.readFileString(`${import.meta.dirname}/fixtures/${name}.jsonl`)
  }).pipe(Effect.provide(BunServices.layer), Effect.orDie)

const messageOf = <A>(result: Result.Result<A, { readonly message: string }>) =>
  Result.map(Result.flip(result), (error) => error.message)

const startedAt = Date.UTC(2026, 10, 15, 6, 41, 5)

describe("Claude Code", () => {
  it.effect("names one session per conversation, the same every time, as a UUID Claude Code accepts", () =>
    Effect.gen(function* () {
      const session = yield* sessionOf("review:sth/sth-life@abc")

      const again = yield* sessionOf("review:sth/sth-life@abc")
      const other = yield* sessionOf("review:sth/sth-life@abd")

      expect(session).toBe(again)
      expect(session).not.toBe(other)
      expect(session).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(sessionPath(session)).toBe(`/home/box/claude/projects/-work/${session}.jsonl`)
    }).pipe(Effect.provide(Digest.layerWebCrypto))
  )

  it("starts a conversation with its session id and resumes it after, with no settings, MCP servers or web tools", () => {
    const run = {
      session: ClaudeSession.make("s-1"),
      resume: false,
      model: "sonnet",
      instructions: "Be brief.",
      decision: undefined
    }

    expect(argv(run)).toEqual([
      "claude",
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--session-id",
      "s-1",
      "--model",
      "sonnet",
      "--append-system-prompt",
      "Be brief.",
      "--permission-mode",
      "bypassPermissions",
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disallowed-tools",
      "WebFetch,WebSearch"
    ])
    expect(argv({ ...run, resume: true }).slice(5, 7)).toEqual(["--resume", "s-1"])
  })

  it("asks for a decision through a JSON schema and says what the decision is for", () => {
    const schema = { type: "object", properties: { empty: { type: "boolean" } } }

    const args = argv({
      session: ClaudeSession.make("s-1"),
      resume: false,
      model: "sonnet",
      instructions: "Be brief.",
      decision: { description: "Whether the file is empty.", schema }
    })

    expect(args.slice(-2)).toEqual(["--json-schema", JSON.stringify(schema)])
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe(
      "Be brief.\n\nWhen you are done, give your decision as the structured output: Whether the file is empty."
    )
  })

  it.effect(
    "reads a session's events into an answer: transcript, tool calls with their failures, tokens and cost",
    () =>
      Effect.gen(function* () {
        const tools = yield* fixture("tools")
        const answer = Result.getOrThrow(answerOf("Read note.txt", eventsOf(tools), startedAt))

        expect(answer.text).toContain('note.txt says "hello"')
        expect(answer.decision).toBeNull()
        expect(answer.tools).toEqual([
          { name: "Read", arguments: '{"file_path":"/work/note.txt"}', failed: false },
          {
            name: "Bash",
            arguments: '{"command":"cat missing.txt","description":"Print contents of missing.txt"}',
            failed: true
          }
        ])
        expect(answer.turns).toBe(2)
        expect(answer.tokens).toEqual({ input: 36213, output: 384, cached: 29343 })
        expect(answer.cost).toBeCloseTo(0.00186, 5)
        expect(answer.transcript.map((turn) => [turn.role, turn.tool, turn.failed])).toEqual([
          ["user", "", false],
          ["model turn", "", false],
          ["tool call", "Read", false],
          ["tool result", "Read", false],
          ["tool call", "Bash", false],
          ["tool result", "Bash", true],
          ["model turn", "", false],
          ["assistant", "", false]
        ])
        expect(answer.transcript[2]?.ms).toBe(13)
        expect(answer.transcript[5]?.text).toBe("Exit code 1\ncat: missing.txt: No such file or directory")
      })
  )

  it.effect("takes the decision from the structured output", () =>
    Effect.gen(function* () {
      const decision = yield* fixture("decision")
      const answer = Result.getOrThrow(answerOf("Is it empty?", eventsOf(decision), startedAt))

      expect(answer.decision).toEqual({
        empty: false,
        why: 'note.txt is 6 bytes long (verified with stat and wc -c) and contains "hello" followed by a newline, so it is not empty.'
      })
      expect(answer.tools.at(-1)?.name).toBe("StructuredOutput")
    })
  )

  it.effect("fails with what Claude Code said when it hit a limit, which tether reads as out of tokens", () =>
    Effect.gen(function* () {
      const limit = yield* fixture("limit")
      const failed = messageOf(answerOf("carry on", eventsOf(limit), startedAt))

      expect(failed).toEqual(Result.succeed("Claude usage limit reached. Your limit will reset at 3am."))
      expect(Option.isSome(outOfTokens(Result.getOrThrow(failed)))).toBe(true)
    })
  )

  it.effect("fails with Anthropic's refusal when the ward's token is refused, recorded behind a real ward", () =>
    Effect.gen(function* () {
      const auth = yield* fixture("auth")
      const failed = messageOf(answerOf("say hi", eventsOf(auth), startedAt))

      expect(failed).toEqual(Result.succeed("Failed to authenticate. API Error: 401 OAuth access token is invalid."))
      expect(Option.isNone(outOfTokens(Result.getOrThrow(failed)))).toBe(true)
    })
  )

  it.effect("fails when the stream stopped before a result, and skips lines that are not its events", () =>
    Effect.gen(function* () {
      const tools = yield* fixture("tools")
      const cut = eventsOf(String.split("\n")(tools).slice(0, 3).join("\n"))

      expect(messageOf(answerOf("x", cut, startedAt))).toEqual(
        Result.succeed("Claude Code stopped before it gave a result")
      )
      expect(eventOf("not json")).toEqual(Option.none())
      expect(eventOf('{"type":"rate_limit_event"}')).toEqual(Option.none())
    })
  )

  it("copes with a sparse session: plain text prompts, results without a call, odd content and missing times", () => {
    const lines = [
      { type: "user", message: { content: "a prompt as plain text" } },
      {
        type: "assistant",
        message: { id: "m1", content: [{ type: "text", text: "  " }, { type: "image" }] },
        timestamp: "not a time"
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "orphan", content: [{ type: "text", text: "a" }, { type: "image" }] },
            { type: "tool_result", tool_use_id: "odd", content: 7 }
          ]
        }
      },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        total_cost_usd: 0,
        usage: { input_tokens: 5, output_tokens: 1 },
        session_id: "s"
      }
    ]

    const answer = Result.getOrThrow(
      answerOf("p", eventsOf(lines.map((line) => JSON.stringify(line)).join("\n")), startedAt)
    )

    const failed = messageOf(
      answerOf("p", eventsOf(JSON.stringify({ ...lines[3], is_error: true, subtype: "error_max_turns" })), startedAt)
    )

    expect(answer.text).toBe("")
    expect(answer.tokens).toEqual({ input: 5, output: 1, cached: 0 })
    expect(answer.transcript.map((turn) => [turn.role, turn.text, turn.tool, turn.at])).toEqual([
      ["user", "p", "", startedAt],
      ["user", "a prompt as plain text", "", startedAt],
      ["model turn", "", "", startedAt],
      ["tool result", "a", "", startedAt],
      ["tool result", "", "", startedAt]
    ])
    expect(failed).toEqual(Result.succeed("Claude Code failed: error_max_turns"))
  })

  it("clips long text in the transcript and times a tool call that never got its result as instant", () => {
    const long = String.repeat(4100)("x")

    const lines = [
      {
        type: "assistant",
        message: {
          id: "m1",
          content: [
            { type: "text", text: long },
            { type: "tool_use", id: "t", name: "Bash", input: {} }
          ]
        },
        timestamp: "2026-11-15T06:41:06.000Z"
      },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        total_cost_usd: 0,
        usage: { input_tokens: 1, output_tokens: 1 },
        session_id: "s"
      }
    ]

    const answer = Result.getOrThrow(
      answerOf("p", eventsOf(lines.map((line) => JSON.stringify(line)).join("\n")), startedAt)
    )

    expect(answer.transcript[2]?.text).toBe(`${String.repeat(4000)("x")}\n… (100 more characters)`)
    expect(answer.transcript[3]?.ms).toBe(0)
  })

  it("keeps the stream's order when a result has no time of its own", () => {
    const lines = [
      {
        type: "assistant",
        message: { id: "m1", content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "ls" } }] },
        timestamp: "2026-11-15T06:41:09.000Z"
      },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "a.txt" }] } },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        total_cost_usd: 0,
        usage: { input_tokens: 1, output_tokens: 1 },
        session_id: "s"
      }
    ]

    const answer = Result.getOrThrow(
      answerOf("p", eventsOf(lines.map((line) => JSON.stringify(line)).join("\n")), startedAt)
    )

    expect(answer.transcript.map((turn) => turn.role)).toEqual(["user", "model turn", "tool call", "tool result"])
    expect(answer.transcript[3]?.at).toBe(answer.transcript[2]?.at)
  })
})
