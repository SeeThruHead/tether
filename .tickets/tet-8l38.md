---
id: tet-8l38
status: closed
deps: [tet-ugwa]
links: []
created: 2026-11-07T01:37:31Z
type: feature
priority: 3
assignee: Shane Keulen
tags: [idea, chat]
---
# Chat client package: every post idempotent by key, checking for the earlier message before a retry

No outbox: the workflow already gives durable at-least-once retries, so the only gap is that Slack chat.postMessage takes no idempotency key. A package of its own (no tether imports, like the provisioner) with post(place, text, { key }), where the workflow passes Activity.idempotencyKey(name) without the attempt. Slack: the key goes in message metadata; on attempt > 1 read the thread's recent replies with metadata and return the existing message instead of posting (needs channels:history and groups:history). Discord: the key as nonce with enforce_nonce. Gitea/GitHub comments: a hidden <!-- tether:<key> --> marker and the same lookup. 429: wait out a short Retry-After, fail retryable on a long one. Returns the message id so later steps can edit it. tether's Chat becomes a thin layer over it.

## Acceptance Criteria

A post whose response is dropped after Slack accepted it is not posted again on retry and returns the first message's id; a first attempt makes exactly one API call.


## Notes

**2026-11-07T02:01:19Z**

Done on sk/touka-ideas (21c7c88, not pushed): @tether/chat with keyed posts (Slack metadata + thread lookup on a repeat, Discord enforced nonce, Intercom at least once), retryable failures, short 429 waits, edit. Forge comments carry a hidden marker and a repeat looks for it; a repeated Change finds its pull request by branch. Repeated comes from tether_attempts, so a restart counts as a repeat, not only a retry.
