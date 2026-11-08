---
id: tet-ugwa
status: closed
deps: []
links: []
created: 2026-11-07T01:37:31Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [idea, server]
---
# Retries at the workflow level: one configurable default policy for every step

Today step puts Effect.retry inside Activity.make, so every attempt lives under one journal entry, and only forge reads opt in (forgeReads). Effect Workflow keys an activity by executionId/name/attempt and Activity.retry bumps CurrentAttempt, so retrying the activity from the workflow journals each attempt separately, like Temporal. Apply Activity.retry outside the activity in step, with a server-configured default (attempts, base delay) and a per-step override (none, or another schedule). Retry only errors flagged retryable: RunFailed must carry retryable through the journal, since the workflow only sees the encoded RunFailed. Writes become at-least-once; the chat client ticket handles duplicate posts.

## Acceptance Criteria

A step whose effect fails retryably twice then succeeds journals three attempts and the run finishes; a non-retryable failure fails the run on the first attempt; the console shows one row per engine attempt.


## Notes

**2026-11-07T01:48:52Z**

Done on sk/touka-ideas (069fa4a, not pushed): step retries from the workflow under the next attempt, StepRetry default from TETHER_STEP_RETRIES / TETHER_STEP_RETRY_BASE_MS, RunFailed carries retryable, non-idempotent writes pass noRetry until the chat client ticket makes them idempotent.
