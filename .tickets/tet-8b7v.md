---
id: tet-8b7v
status: closed
deps: []
links: []
created: 2026-11-08T02:28:11Z
type: feature
priority: 1
assignee: Shane Keulen
parent: tet-cyu3
tags: [provisioner, aws]
---
# AWS runtime: EC2 boxes from baked AMIs, security groups to the ward, sizes as instance types

AwsRuntime and Ec2 in provisioner/packages/sandbox/src/aws, AwsLimits and AwsSecretFiles in provisioner/packages/box/src/aws, TETHER_PROVISIONER=aws in the server. Bakes an AMI per spec on a builder instance, launches boxes tagged with name, image and ward token, reconciles the box key and three security groups on startup, seals by moving a box to a group with no egress, resizes by changing instance type.

