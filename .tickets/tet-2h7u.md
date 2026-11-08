---
id: tet-2h7u
status: open
deps: []
links: [tet-cyu3]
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


## Notes

**2026-11-08T02:57:56Z**

The EC2 part landed on main (the AWS provisioner epic): boxes are EC2 instances launched from AMIs baked per spec, in security groups whose only egress is the ward, sealing by group swap, tested end to end against Floci. Still open here: capture, new-from-image and reimage of a running box, which wait on the Images ticket's Runtime contract, and claiming boxes, which waits on the provisioner's public API.
