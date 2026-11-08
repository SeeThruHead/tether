---
id: tet-cyu3
status: open
deps: []
links: [tet-2h7u]
created: 2026-11-08T02:28:11Z
type: epic
priority: 1
assignee: Shane Keulen
tags: [provisioner, aws]
---
# Provisioner on AWS: EC2 boxes, conversations in S3, settings in Secrets Manager, journal on RDS

The provisioner's main home is AWS. One small always-on instance runs the server, the ward and the provisioner; boxes are EC2 instances launched per run from AMIs baked per spec, behind security groups that let them reach only the ward; Pi's conversations are mirrored to S3; the server's settings come from Secrets Manager; the journal can be RDS Postgres. No EKS. Design, setup and costs in docs/aws.md.

