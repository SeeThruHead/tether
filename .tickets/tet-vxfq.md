---
id: tet-vxfq
status: closed
deps: []
links: []
created: 2026-11-08T02:59:15Z
type: feature
priority: 2
assignee: Shane Keulen
parent: tet-22j7
tags: [provisioner, agent]
---
# Agent stdio to a box on a remote provisioner

attach returns an argv that only works on the provisioner's host. Bridge pi-env's stdio over a socket on the provisioner so tether and the provisioner can live on different machines.


## Notes

**2026-11-08T16:02:24Z**

Done: the provisioner serves /attach (AttachSocket in @tether/box), a WebSocket that runs the box's attach command on its host and pipes stdin, stdout, stderr and the exit code. BoxesClient.layer answers attach with an argv running the relay (provisioner/packages/client/tools/attach.ts), so pi-env's Connection reaches the box through the provisioner. Proven against the real daemon in a Docker box from a separate provisioner process (hello, exec with 50k lines, file write and read). Found and fixed on the way: since tether began uploading pi-env through the upload call it landed mode 644, so agent steps would fail with exit 126; upload now takes executable. Once deployed, the homelab tether service no longer needs DOCKER_HOST or the socket proxy.
