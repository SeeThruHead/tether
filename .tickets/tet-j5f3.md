---
id: tet-j5f3
status: open
deps: []
links: []
created: 2026-11-08T02:28:24Z
type: task
priority: 1
assignee: Shane Keulen
parent: tet-cyu3
tags: [aws]
---
# First run on a real AWS account

Floci accepts any credentials and runs instances as containers. On a real account check: the IAM policy in deploy/aws/iam-policy.json is enough and no more, a bake from the official Debian 13 AMI (cloud-init, disable_root, boot and bake times), the control plane from deploy/aws/control-plane.yaml, security groups that name the control plane's group, spot launches.

## Acceptance Criteria

aws-e2e passes against a real account with the control plane's role and no other credentials.

