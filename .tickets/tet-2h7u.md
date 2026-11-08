---
id: tet-2h7u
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
# AWS backend: boxes as EC2 instances, images as AMIs and EBS snapshots, egress only through the ward

capture = snapshot to an AMI, new-from-image = launch from it, reimage = replace the root volume. Private subnet with no NAT gateway and a security group that allows only the ward. Run first in the work AWS account from the work laptop.

## Acceptance Criteria

A box claimed on AWS can be snapshotted, forked and released, and its only route out is the ward.

