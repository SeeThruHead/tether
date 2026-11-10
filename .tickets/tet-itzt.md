---
id: tet-itzt
status: open
deps: []
links: []
created: 2026-11-10T06:47:06Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-uww3
---
# Mention router: an @mention picks the workflow it needs, answers questions with read-only tools

Shane 2026-11-10: '@tether-bot how many repos are in my homelab?' today starts Reply, an agent in a box that could only count the repos tether-bot can see. Build a Mention workflow: classify the message (answer, inspect, review, change, label, status, clarify) and extract repo or PR; start the matching workflow as a durable child run, reply at once with a link and post the result in the thread; answer questions with read-only host tools (list Shane's Gitea repos with a read-only token, read tether's runs and schedules, search code) without a box; only Shane's Discord account may start runs that change things.

