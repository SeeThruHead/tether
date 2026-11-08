---
id: tet-yqgi
status: closed
deps: []
links: []
created: 2026-11-08T02:59:15Z
type: feature
priority: 0
assignee: Shane Keulen
parent: tet-22j7
tags: [provisioner, api]
---
# Provisioner contract: the Boxes RPC group and a provisioner server that serves it

In @tether/provisioner-client: Spec, Size and Egress (proxy host, port and the CA to trust) as Schemas, a branded box name, ProvisionerError, and calls declared with Endpoint: claim (build or find the image by spec hash, start or reattach the box, mint its ward token and point it at the proxy; returns name, image, token, reused), find, list, exec, upload, stop, resume, seal, unseal, rename, release, attach. provisioner/apps/server serves the group over HTTP on top of the Docker, Proxmox or AWS runtime, with a project token.

## Acceptance Criteria

The group's handlers are tested in process against the fake runtimes; the server starts with each runtime's config.

