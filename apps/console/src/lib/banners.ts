import type { AttemptView, RunDetail } from "@tether/api"
import { String } from "effect"
import { duration } from "./view.ts"

export type BannerTone = "calm" | "warn" | "alarm"

export type Banner = { readonly key: string; readonly tone: BannerTone; readonly title: string; readonly text: string }

const latestOf = (attempts: ReadonlyArray<AttemptView>, step: string): AttemptView | undefined =>
  attempts.filter((attempt) => attempt.step === step).at(-1)

const waitingBanner = (detail: RunDetail, now: number): ReadonlyArray<Banner> => {
  const last = detail.events.at(-1)
  if (last?.kind !== "waiting") return []
  const since = `for ${duration(now - last.at)}`
  if (String.includes("out of tokens")(last.detail))
    return [
      {
        key: "tokens",
        tone: "calm",
        title: "Out of model tokens",
        text: `${last.detail}. Waiting ${since}; the conversation is saved and carries on when the limit resets.`
      }
    ]
  return [
    { key: "waiting", tone: "calm", title: "Waiting", text: `${last.detail}. Waiting ${since}; nothing needs doing.` }
  ]
}

const retryingBanners = (detail: RunDetail): ReadonlyArray<Banner> =>
  detail.steps
    .filter((step) => step.status === "running")
    .flatMap((step) => {
      const tries = detail.attempts.filter((attempt) => attempt.step === step.name)
      const failed = tries.filter((attempt) => attempt.failure !== null)
      const last = failed.at(-1)?.failure ?? null
      if (last === null) return []
      return [
        {
          key: `retrying ${step.name}`,
          tone: "warn" as const,
          title: `${step.name} is on attempt ${tries.length}`,
          text: `${failed.length} earlier attempt${failed.length === 1 ? "" : "s"} failed. The last: ${last.tag}: ${last.message}`
        }
      ]
    })

const cutOffBanners = (detail: RunDetail): ReadonlyArray<Banner> =>
  [...new Set(detail.attempts.map((attempt) => attempt.step))].flatMap((step) => {
    const latest = latestOf(detail.attempts, step)
    if (latest?.status !== "interrupted") return []
    return [
      {
        key: `cut off ${step}`,
        tone: "alarm" as const,
        title: `A server restart cut off ${step}`,
        text: `Attempt ${latest.n} was running on boot ${latest.boot} when that process stopped. It runs again when a server picks the run up from its journal.`
      }
    ]
  })

export const bannersOf = (detail: RunDetail, now: number): ReadonlyArray<Banner> =>
  detail.run.endedAt === null
    ? [...cutOffBanners(detail), ...retryingBanners(detail), ...waitingBanner(detail, now)]
    : []
