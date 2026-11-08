---
id: tet-1fvc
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
# Images: capture, list, remove, new-from-image and reimage in the Runtime contract; snapshot, revert, fork and pool reset built from them

Every backend implements five image functions; snapshot = capture, revert = reimage, fork = capture then N new boxes from the image, pool reset = reimage from the clean image. Images are disk only (no RAM, so no in-memory secrets) and independent of the box they came from. Docker: commit and create from the image. Proxmox: linked clones of a captured template.

## Acceptance Criteria

Snapshot a running box, change it, revert it; fork it into three; each works on Docker and Proxmox, through the provisioner API.

