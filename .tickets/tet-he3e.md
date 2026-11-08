---
id: tet-he3e
status: open
deps: []
links: []
created: 2026-11-04T20:54:31Z
type: epic
priority: 2
assignee: Shane Keulen
---
# Later: tether as a general Effect cluster and workflow viewer (from Shane talking to Mattia at Effect)

Shane showed tether's UI to Mattia (Effect). Ideas to discuss later, not to start: (1) Mattia thinks a general Effect cluster and workflow tool is fine to build; tether is workflow-focused because Temporal is, but leaning into Effect Cluster could be better. (2) Inputs and outputs are Temporal-style JSON today; use Effect Schema for them instead, and do a pass across the whole app to lean into Effect generally. (3) Effect cluster and workflow keep their state in APIs and data stores that a viewer could read after the fact, completely passively, with no hooks in the workflows: like Temporal UI, which you point at a cluster rather than embed. That suggests decoupling the viewer from tether. Open question: is it a service you run and point at an Effect workflow deployment, or a service plus a layer you add to your cluster or workflow to hook it up? (4) Lean harder into OpenTelemetry: point the viewer at an OTel collector and show what it reports alongside the workflows.

