import { onCron, type TimeZone } from "./Cron.ts"
import { Array, DateTime, Duration, Effect, Layer, Option, Order, Record, Result, Schema, String } from "effect"
import { Chat, type Place } from "./chat/Chat.ts"
import { type RoomChannel, RoomMessageKey, Rooms } from "./Rooms.ts"
import { type RunRow, RunsRepo } from "./RunsRepo.ts"

export type SummaryOptions = {
  readonly place: Option.Option<Place>
  readonly rooms: Option.Option<RoomChannel>
  readonly cron: string
  readonly timeZone: TimeZone
  readonly console: string
}

const window = Duration.hours(24)

const Target = Schema.fromJsonString(
  Schema.Struct({
    owner: Schema.optionalKey(Schema.String),
    repo: Schema.optionalKey(Schema.String),
    number: Schema.optionalKey(Schema.Finite),
    sha: Schema.optionalKey(Schema.String)
  })
)

const Findings = Schema.fromJsonString(
  Schema.Struct({ must: Schema.Finite, should: Schema.Finite, issue: Schema.NullOr(Schema.String) })
)

const escape = globalThis.String.fromCharCode(27)

const ansi = new RegExp(`${escape}\\[[0-9;]*m`, "g")

const drawing = /[\u2500-\u257f]/g

const cause = /\berror\b|\bfailed\b|assert|exception|panic|\u00d7/i

const readable = (line: string) => String.trim(String.replaceAll(drawing, "")(line))

const meaningful = (line: string) => /[a-z0-9]/i.test(line) && !String.startsWith("\u2713")(line)

export const firstLine = (text: string) => {
  const lines = Array.filter(Array.map(String.split("\n")(String.replaceAll(ansi, "")(text)), readable), meaningful)
  const headline = String.replace(/:$/, "")(Array.head(lines).pipe(Option.getOrElse(() => String.trim(text))))
  const reason = Array.findFirst(Array.drop(lines, 1), (line) => cause.test(line))

  return String.substring(
    0,
    240
  )(Option.match(reason, { onNone: () => headline, onSome: (line) => `${headline}: ${line}` }))
}

const scheme = /^[a-z]+:\/\//

const repoOf = (target: { readonly owner?: string; readonly repo?: string }): string => {
  if (target.owner !== undefined) return ` ${target.owner}/${target.repo ?? ""}`

  if (target.repo === undefined) return ""

  return ` ${String.replace(/\.git$/, "")(String.replace(scheme, "")(target.repo))}`
}

export const targetOf = (run: RunRow): string =>
  Option.match(Schema.decodeOption(Target)(run.input), {
    onNone: () => "",
    onSome: (target) => {
      const repo = repoOf(target)
      const pull = target.number === undefined ? "" : `#${target.number}`
      const commit = target.sha === undefined ? "" : `@${String.substring(0, 7)(target.sha)}`

      return `${repo}${pull}${commit}`
    }
  })

const link = (console: string, run: RunRow) => `<${console}/console/runs/${run.id}>`

const failedLine = (console: string) => (run: RunRow) =>
  `- ${run.workflow}${targetOf(run)}: ${firstLine(run.error ?? "failed without saying why")} ${link(console, run)}`

const goingLine = (console: string) => (run: RunRow) =>
  `- ${run.workflow}${targetOf(run)}: ${firstLine(run.latest ?? "started")} ${link(console, run)}`

const codexLines = (runs: ReadonlyArray<RunRow>): ReadonlyArray<string> => {
  const reviews = Array.filter(runs, (run) => run.workflow === "CodexReview" && run.status === "done")

  if (!Array.isReadonlyArrayNonEmpty(reviews)) return []
  const findings = Array.getSomes(Array.map(reviews, (run) => Schema.decodeOption(Findings)(run.output ?? "")))
  const flagged = Array.filter(findings, (found) => found.issue !== null)

  return [
    "**Codex review**",
    `- ${reviews.length} commits reviewed, ${reviews.length - flagged.length} clean`,
    ...Array.map(flagged, (found) => `- ${found.must} MUST, ${found.should} SHOULD: <${found.issue ?? ""}>`)
  ]
}

const doneLine = (runs: ReadonlyArray<RunRow>): ReadonlyArray<string> => {
  const done = Array.filter(runs, (run) => run.status === "done")

  if (!Array.isReadonlyArrayNonEmpty(done)) return []

  const counts = Record.map(
    Array.groupBy(done, (run) => run.workflow),
    (group) => group.length
  )

  const listed = Array.map(
    Array.sort(
      Record.toEntries(counts),
      Order.mapInput(Order.String, ([name]: readonly [string, number]) => name)
    ),
    ([name, count]) => `${name} ${count}`
  )

  return ["**Done**", `- ${Array.join(listed, ", ")}`]
}

const section = (title: string, lines: ReadonlyArray<string>) =>
  Array.isReadonlyArrayNonEmpty(lines) ? [`**${title}**`, ...lines] : []

export const summarize = (runs: ReadonlyArray<RunRow>, console: string): string => {
  if (!Array.isReadonlyArrayNonEmpty(runs)) return "**tether, the last 24 hours**\nNothing ran."
  const failed = Array.filter(runs, (run) => run.status === "failed")
  const going = Array.filter(runs, (run) => run.ended_at === null)
  const done = Array.filter(runs, (run) => run.status === "done")

  return Array.join(
    [
      "**tether, the last 24 hours**",
      `${runs.length} runs: ${done.length} done, ${failed.length} failed, ${going.length} still going.`,
      ...section("Failed", Array.map(failed, failedLine(console))),
      ...section("Still going", Array.map(going, goingLine(console))),
      ...codexLines(runs),
      ...doneLine(runs)
    ],
    "\n"
  )
}

const bracketedLink = /<(https?:\/\/[^>\s]+)>/g

export const forRooms = (text: string): string => String.replaceAll(bracketedLink, "$1")(text)

const keyFor = (kind: string, now: DateTime.Utc) =>
  RoomMessageKey.make(`tether:${kind}:${DateTime.formatIsoDateUtc(now)}`)

const sendEverywhere = Effect.fnUntraced(function* (options: SummaryOptions, kind: string, text: string) {
  const now = yield* DateTime.now
  const chat = yield* Chat
  const rooms = yield* Rooms
  const toChat = Option.match(options.place, { onNone: () => Effect.void, onSome: (place) => chat.post(place, text) })

  const toRooms = Option.match(options.rooms, {
    onNone: () => Effect.void,
    onSome: (channel) => rooms.post({ channel, text: forRooms(text), key: keyFor(kind, now) })
  })

  const [chatPost, roomsPost] = yield* Effect.all([Effect.result(toChat), Effect.result(toRooms)])

  if (Result.isFailure(chatPost))
    yield* Effect.logWarning(`the ${kind} did not reach chat: ${chatPost.failure.message}`)

  if (Result.isFailure(roomsPost))
    yield* Effect.logWarning(`the ${kind} did not reach the rooms: ${roomsPost.failure.message}`)

  if (Result.isFailure(chatPost)) return yield* chatPost.failure

  if (Result.isFailure(roomsPost)) return yield* roomsPost.failure
})

export const sendSummary = Effect.fn("Morning.sendSummary")(function* (options: SummaryOptions) {
  const now = yield* DateTime.now
  const from = DateTime.toDateUtc(DateTime.subtractDuration(now, window))
  const runs = yield* (yield* RunsRepo).since(from)
  yield* sendEverywhere(options, "summary", summarize(runs, options.console))
})

const reportFailure = Effect.fnUntraced(function* (options: SummaryOptions, reason: string) {
  yield* Effect.logWarning(`could not send the morning summary: ${reason}`)
  yield* sendEverywhere(
    options,
    "summary-failed",
    `**tether could not build this morning's summary:** ${firstLine(reason)}`
  ).pipe(Effect.catch((error) => Effect.logError(`could not report the failed summary either: ${error.message}`)))
})

export const MorningSummary = (options: SummaryOptions) =>
  Layer.effectDiscard(
    Effect.forkScoped(
      sendSummary(options).pipe(
        Effect.catch((error) => reportFailure(options, error.message)),
        onCron(options.cron, options.timeZone)
      )
    )
  )
