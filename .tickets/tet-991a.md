---
id: tet-991a
status: open
deps: []
links: []
created: 2026-11-10T05:54:19Z
type: bug
priority: 0
assignee: Shane Keulen
parent: tet-uww3
---
# Nightly review runs end to end on sth-life and its result reaches Shane

The 9 Nov nightly run never reviewed: pi-env exit 126 (fixed in cffda2d) and moon could not fetch its bun toolchain because proto's offline check pings Google/Cloudflare DNS directly, which a box cannot reach (fix: PROTO_OFFLINE=0 while the ward is in front). No run on 10 Nov. Results go to PRs nobody sees: add a morning summary.


## Notes

**2026-11-10T06:15:55Z**

146859e: PROTO_OFFLINE=0 in the run spec (proto's offline check pings DNS directly, which boxes cannot reach; it broke moon in prepare and in sth-life's pre-push hook, so every nightly since 3 Nov failed at push). A new night supersedes an unanswered review PR (closes it, ending that run). Still to do: a morning summary (where it goes is Shane's call: no chat is configured on the homelab tether), and confirm tonight's run on sth-life end to end.

**2026-11-10T06:49:12Z**

bbdd7a8: morning summary to Discord #tether at 08:00 (TETHER_SUMMARY_CHANNEL, TETHER_SUMMARY_CRON); homelab asked to set TETHER_DISCORD_TOKEN from operator/tether/discord-token.
