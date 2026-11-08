---
id: tet-oyfs
status: closed
deps: []
links: []
created: 2026-11-08T02:28:11Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-cyu3
tags: [aws, testing]
---
# End-to-end check of the AWS runtime against Floci

deploy/floci (Floci with security groups enforced and a Debian 13 systemd image for the AMI), aws-demo (the ward demo on EC2 boxes) and aws-e2e: journal on RDS with its address in Secrets Manager, a box behind the ward, allowed and refused calls, no internet around the ward, Pi's conversation in S3 across a box stop and resume, teardown.

