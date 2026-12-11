import { Clock, Context, Effect, FileSystem, Layer, Option, Ref, Schema } from "effect"

export const Label = Schema.Struct({ name: Schema.String, description: Schema.String })

export type Label = typeof Label.Type

export const Comment = Schema.Struct({ author: Schema.String, body: Schema.String, at: Schema.Finite })

export type Comment = typeof Comment.Type

export const ReviewComment = Schema.Struct({
  path: Schema.String,
  position: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  body: Schema.String
})

export const Review = Schema.Struct({
  id: Schema.Finite,
  author: Schema.String,
  body: Schema.String,
  state: Schema.String,
  comments: Schema.Array(ReviewComment)
})

export type Review = typeof Review.Type

export const Pull = Schema.Struct({
  number: Schema.Finite,
  title: Schema.String,
  body: Schema.String,
  head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
  files: Schema.Array(
    Schema.Struct({
      filename: Schema.String,
      status: Schema.String,
      additions: Schema.Finite,
      deletions: Schema.Finite
    })
  ),
  labels: Schema.Array(Schema.String),
  comments: Schema.Array(Comment),
  merged: Schema.optionalKey(Schema.Boolean),
  closed: Schema.optionalKey(Schema.Boolean),
  fromApi: Schema.optionalKey(Schema.Boolean),
  reviews: Schema.optionalKey(Schema.Array(Review))
})

export type Pull = typeof Pull.Type

export const CommitStatus = Schema.Struct({
  sha: Schema.String,
  state: Schema.String,
  context: Schema.String,
  description: Schema.String,
  target_url: Schema.String
})

export type CommitStatus = typeof CommitStatus.Type

export const RepoIssue = Schema.Struct({
  number: Schema.Finite,
  title: Schema.String,
  body: Schema.String,
  author: Schema.optionalKey(Schema.String),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  comments: Schema.optionalKey(Schema.Array(Schema.String)),
  state: Schema.optionalKey(Schema.Literals(["open", "closed"]))
})

export type RepoIssue = typeof RepoIssue.Type

export const Repo = Schema.Struct({
  owner: Schema.String,
  name: Schema.String,
  cloneUrl: Schema.String,
  labels: Schema.Array(Label),
  pulls: Schema.Array(Pull),
  head: Schema.optionalKey(Schema.String),
  statuses: Schema.optionalKey(Schema.Array(CommitStatus)),
  issues: Schema.optionalKey(Schema.Array(RepoIssue))
})

export type Repo = typeof Repo.Type

export const ChatMessage = Schema.Struct({
  id: Schema.String,
  channel: Schema.String,
  thread: Schema.optional(Schema.String),
  author: Schema.String,
  text: Schema.String,
  reactions: Schema.Array(Schema.String),
  at: Schema.Finite
})

export type ChatMessage = typeof ChatMessage.Type

export const Issue = Schema.Struct({
  key: Schema.String,
  summary: Schema.String,
  description: Schema.String,
  reporter: Schema.String,
  status: Schema.String,
  priority: Schema.String,
  labels: Schema.Array(Schema.String),
  comments: Schema.Array(Comment)
})

export type Issue = typeof Issue.Type

export const Conversation = Schema.Struct({
  id: Schema.String,
  customer: Schema.String,
  parts: Schema.NonEmptyArray(Comment),
  state: Schema.String
})

export type Conversation = typeof Conversation.Type

export const Event = Schema.Struct({
  at: Schema.Finite,
  service: Schema.Literals(["github", "slack", "discord", "jira", "intercom", "world"]),
  direction: Schema.Literals(["to tether", "from tether", "world"]),
  summary: Schema.String
})

export type Event = typeof Event.Type

export const State = Schema.Struct({
  repos: Schema.Array(Repo),
  slack: Schema.Array(ChatMessage),
  discord: Schema.Array(ChatMessage),
  issues: Schema.Array(Issue),
  conversations: Schema.Array(Conversation),
  events: Schema.Array(Event),
  counter: Schema.Finite
})

export type State = typeof State.Type

const StateJson = Schema.fromJsonString(State)

const labels: ReadonlyArray<Label> = [
  { name: "bug", description: "Something is broken" },
  { name: "feature", description: "New behaviour" },
  { name: "docs", description: "Documentation only" },
  { name: "tests", description: "Tests only" },
  { name: "refactor", description: "No behaviour change" },
  { name: "ci", description: "Build and CI" },
  { name: "risky", description: "Touches money maths or public API" },
  { name: "tether", description: "" }
]

export const initial: State = {
  repos: [
    {
      owner: "acme",
      name: "shop",
      cloneUrl: "https://gitea.sthloc.vip/sth/tether-playground.git",
      labels,
      pulls: []
    }
  ],
  slack: [],
  discord: [],
  issues: [],
  conversations: [],
  events: [],
  counter: 100
}

export class World extends Context.Service<
  World,
  {
    readonly state: Effect.Effect<State>
    update<A>(change: (state: State, now: number) => readonly [A, State]): Effect.Effect<A>
    log(event: Omit<Event, "at">): Effect.Effect<void>
    reset: Effect.Effect<void>
  }
>()("tether/world/World") {
  static readonly layer = Layer.effect(
    World,
    Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis
      const ref = yield* Ref.make({ ...initial, counter: Math.floor(started / 1000) % 1_000_000 })

      const update = <A>(change: (state: State, now: number) => readonly [A, State]) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.modify(ref, (state) => change(state, now)))

      return World.of({
        state: Ref.get(ref),
        update,
        log: (event) =>
          update((state, now) => [undefined, { ...state, events: [...state.events, { ...event, at: now }] }]),
        reset: Ref.update(ref, (state) => ({ ...initial, counter: state.counter }))
      })
    })
  )

  static readonly layerFile = (file: string) =>
    Layer.effect(
      World,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const started = yield* Clock.currentTimeMillis
        const saved = yield* fs.readFileString(file).pipe(Effect.flatMap(Schema.decodeEffect(StateJson)), Effect.option)
        const fresh = { ...initial, counter: Math.floor(started / 1000) % 1_000_000 }

        const ref = yield* Ref.make<State>(
          Option.match(saved, { onNone: () => fresh, onSome: (state) => ({ ...fresh, ...state }) })
        )

        const save = Effect.flatMap(Ref.get(ref), (state) =>
          Effect.ignore(Effect.flatMap(Schema.encodeEffect(StateJson)(state), (text) => fs.writeFileString(file, text)))
        )

        const update = <A>(change: (state: State, now: number) => readonly [A, State]) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => Ref.modify(ref, (state) => change(state, now))).pipe(
            Effect.tap(() => save)
          )

        return World.of({
          state: Ref.get(ref),
          update,
          log: (event) =>
            update((state, now) => [undefined, { ...state, events: [...state.events, { ...event, at: now }] }]),
          reset: Effect.andThen(
            Ref.update(ref, (state) => ({ ...initial, counter: state.counter })),
            save
          )
        })
      })
    )
}

export const nextId = (state: State): readonly [number, State] => [
  state.counter + 1,
  { ...state, counter: state.counter + 1 }
]
