---
id: tet-h169
status: closed
deps: []
links: []
created: 2026-11-08T02:59:15Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-22j7
tags: [provisioner, deploy]
---
# The provisioner as its own container on ubuntu-docker, and the ward demo through it

An image and a stack for provisioner/apps/server next to tether's, tether pointed at it, the ward demo run through it.


## Notes

**2026-11-08T03:31:54Z**

Live: homelab b78a99b runs tether-provisioner from the tether image (bun tools/provisioner.ts, port 7710 on the internal network, Docker through tether-socket-proxy) and tether uses it through TETHER_PROVISIONER_URL. First deploy failed because the image did not install the provisioner app's dependencies; fixed in d57027b.
