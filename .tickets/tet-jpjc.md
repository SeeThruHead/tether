---
id: tet-jpjc
status: open
deps: []
links: []
created: 2026-11-05T18:52:27Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-0v4r
tags: [provisioner]
---
# Leases: pooled boxes on expiring claims that reset to clean when released

A claim holds a pooled box on a lease with a time limit and a generation number, so a stale renew or release cannot act on a newer lease, and the host's boot id voids every lease after a reboot. On release or expiry the box's ward token is revoked first, then the box is reimaged from its clean image. Serves the box pool ticket.

## Acceptance Criteria

A box released by one claim and taken by the next carries nothing from the first: no files, no processes, a dead old token.

