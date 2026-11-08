# Running the provisioner on AWS

The provisioner's main home is AWS. Tether itself does not need AWS; the provisioner it talks to does. This page says
how the pieces map onto AWS, how it is tested without an AWS account, and what it costs. Prices are us-east-1 list
prices looked up on 2026-11-07 (sources at the end).

## The shape

No EKS and no Kubernetes. EKS charges $0.10 an hour per cluster ($73 a month) before it runs anything, and boxes are
better as plain EC2 instances than as pods: each box is a whole machine with its own disk, kernel and security group.

- **One small always-on instance** (the control plane) runs the tether server, the ward and the provisioner, with
  Postgres on the same instance to start. It sits in a public subnet with a public IPv4 address so the ward can reach
  model providers, GitHub and package mirrors.
- **Boxes are EC2 instances launched per run** from an image baked from the box's spec, in a private subnet with no
  route to the internet. They are terminated when the run is done (or stopped between turns, keeping their disk).
  Spot is a switch (`TETHER_AWS_SPOT`), as a persistent request that stops rather than terminates on interruption, so a
  stopped spot box resumes like any other.
- **S3** holds Pi Durable's conversations. **Secrets Manager** holds the server's settings. **RDS** is an option for
  the journal when one instance's Postgres is no longer enough.

There is no NAT gateway: boxes never talk to the internet directly, only to the ward, so nothing in the private subnet
needs a route out. That saves $0.045 an hour ($33 a month) plus $0.045 per GB.

## How each piece maps

| On Docker or Proxmox | On AWS |
| --- | --- |
| an image or template named by the spec's hash | an AMI tagged `tether-image=<tag>`, baked once per spec |
| a container, or a linked clone of a template | an EC2 instance tagged `Name`, `owner=tether`, `tether-image`, `tether-token` |
| tether's SSH key in the template | an EC2 key pair, `tether-box`, imported on start |
| Proxmox firewall: in SSH from tether, out only the ward | security group `tether-box`: in 22 from the control plane, out only the ward's port |
| sealing turns the ward rule off | sealing moves the instance to `tether-sealed`, which lets nothing out |
| CPU and memory limits | the smallest instance type that holds them (`instanceType` in `Ec2.ts`) |
| `~/.local/state/tether/agent/<id>` on the host | the same directory, mirrored to `s3://<bucket>/agent/<id>/` around every agent step |
| Postgres in Docker | Postgres on the control plane, or RDS through `TETHER_DATABASE_URL` |
| env files and `~/.config/tether/*` | one Secrets Manager secret of settings, named by `TETHER_SECRETS` |

### Images

`AwsRuntime.image` launches a builder from the base AMI (official Debian 13, user `admin`) in the `tether-build`
security group, which may reach the internet, runs the same install, files, setup and env steps the Proxmox template
build runs, saves the instance as an AMI with `CreateImage`, waits until it is available and terminates the builder,
also when the bake fails. A stale image of the same tag (failed or half-made) is deregistered first. The bake script
lets root log in with tether's key through cloud-init's `disable_root: false`, so boxes from the image are reached as
root, as on Proxmox.

### Boxes and the ward

The ward runs on the control plane, one process for every box, exactly as at home. A box's proxy settings point at the
control plane's private address, written into `/etc/environment` over SSH after start (never in user data, so the
box's token is not in instance metadata). The `tether-box` group's only egress rule is TCP to the ward's port on the
control plane's address, so the box cannot get around the ward even if a process inside ignores the proxy. The
end-to-end check proves this: `/dev/tcp/1.1.1.1/443` is closed from inside a box while the ward's allowed hosts answer.

The provisioner creates the key pair and the three security groups itself on startup and reconciles their rules, so
the only infrastructure to make by hand is the VPC, its two subnets, the bucket and the control plane's role.

### Pi Durable's state

Pi keeps a conversation as JSONL files in a directory (`main.jsonl` plus `doc-*` and `task-*` side files). The agent
now takes a `Mirror`: before a step it restores the directory from S3 when this machine has never seen it, and after
the step (also when the step fails) it saves the files and removes objects for files Pi deleted. The control plane is
the only writer, so S3 is the copy that outlives the instance: a replaced control plane picks every conversation up on
its next step. `Mirror.none` keeps today's behaviour at home.

### Secrets

With `TETHER_SECRETS=tether/server`, the server reads that secret (a JSON object of settings such as
`TETHER_GITEA_TOKEN`, `GITHUB_TOKEN`, `TETHER_HOOK_SECRET`, `TETHER_DATABASE_URL`) as a second config source under the
environment. The control plane's instance role is the only credential; the SDK finds it through instance metadata.
Box secrets (`Box.secret`) are still written over SSH; the ward still injects credentials on the way out.

## Configuration

`TETHER_PROVISIONER=aws` with:

- `TETHER_AWS_VPC`, `TETHER_AWS_SUBNET` (the private subnet for boxes)
- `TETHER_AWS_SOURCE`: who may SSH into boxes, a CIDR or the control plane's security group id (`sg-...`)
- `TETHER_AWS_WARD`: the control plane's private address
- `TETHER_AWS_BASE_IMAGE`, `TETHER_AWS_BASE_USER` (`admin` for Debian's AMI)
- `TETHER_AWS_ADDRESS`: `private` on AWS; `public` on Floci
- `TETHER_AWS_SPOT`, `TETHER_BOX_CPUS`, `TETHER_BOX_MEMORY_GIB`
- `TETHER_STATE_BUCKET` for the S3 mirror, `TETHER_SECRETS` for settings
- `TETHER_POOL=0`: at home the server keeps two warm boxes running; on AWS each would be an always-on instance

## Setting up a real account

Not yet run against a real account; these are the pieces it needs.

1. A VPC with a public subnet (the control plane, with an internet gateway) and a private subnet with no route out
   (boxes).
2. A bucket for conversations, and a Secrets Manager secret `tether/server` holding the server's settings as JSON.
3. A role for the control plane from `deploy/aws/iam-policy.json` (put the bucket's name in it). It can launch, tag and
   change only instances tagged `owner=tether`.
4. The control plane: a t3.small from the Debian 13 AMI in the public subnet, with that role and
   `deploy/aws/control-plane.yaml` as user data (fill in the repo, bucket, VPC, box subnet and base image). It installs
   Postgres and Bun, checks out tether, makes the box key and starts `tether.service`, which reads the instance's
   region, private address (the ward) and security group (allowed to SSH into boxes) from instance metadata at each
   start. Pi's model login (`~/.config/tether/credentials.json`) is made once on the instance.

## Testing against Floci

[Floci](https://floci.io) emulates AWS locally: EC2 instances are Docker containers, security groups are enforced with
nftables, RDS is a real Postgres, and S3, Secrets Manager and IAM answer. `deploy/floci/up.sh` starts it on STHDEV with
a Debian 13 systemd image standing in for the official AMI, and makes a box key.

```sh
deploy/floci/up.sh
source deploy/floci/env.sh
bun run --cwd provisioner/apps/demo aws-demo --port 7701      # the ward demo, on EC2 boxes
bun run --cwd tether/apps/server aws-e2e                      # the whole path, checked
```

`aws-e2e` creates the journal on RDS with its address in Secrets Manager and has the server's code read it back and
write a run; bakes an image and launches a box behind the ward; runs an allowed and a refused request through the
ward and checks the box cannot reach the internet around it; writes a Pi conversation and mirrors it to S3; stops the
box, forgets the conversation locally, resumes the box (its disk intact) and restores and reopens the conversation;
then terminates the box. On STHDEV the ward's port has a ufw rule (`tether-ward-from-boxes`) letting Docker networks
reach it.

What Floci cannot prove, and needs one run on a real account: IAM policies and SigV4 (Floci accepts any credentials),
real boot times and AMI bakes (instances are containers), spot interruptions, cloud-init on the real Debian AMI, and
security groups referring to other groups across subnets.

## What it costs

On demand, 730 hours a month.

**Idle**, the control plane and storage with no runs going:

| | |
| --- | --- |
| control plane, t3.small ($0.0208/h) | $15.18 |
| its 20 GB gp3 disk ($0.08/GB-month) | $1.60 |
| its public IPv4 address ($0.005/h) | $3.65 |
| Secrets Manager, one secret | $0.40 |
| S3, a few GB of conversations ($0.023/GB-month) and requests | under $0.25 |
| baked images, say 10 GB of snapshots ($0.05/GB-month) | $0.50 |
| **total** | **about $21.60 a month** |

RDS instead of Postgres on the instance adds a db.t4g.micro (listed from $0.016/h, about $11.70 a month) and its
storage. EKS alone would be $73 a month; a NAT gateway another $33.

**Per run**, a box exists only while its run does:

| box | on demand | spot (current) | a 30-minute run |
| --- | --- | --- | --- |
| t3.small, 2 vCPU 2 GiB | $0.0208/h | about $0.006/h | 1 cent on demand |
| t3.xlarge, 4 vCPU 16 GiB (the server's default 4 CPU, 8 GiB) | $0.1664/h | about $0.048/h | 8 cents on demand, 2.4 cents on spot |

An 8 GB box disk adds about a tenth of a cent an hour. Burstable t3 boxes that run hot for long also pay CPU credits
($0.05 per vCPU-hour above baseline). A hundred 30-minute runs a month on t3.xlarge come to about $8 on demand, $2.40
on spot.

Sources: instances.vantage.sh for EC2 and RDS prices (updated 2026-11-08), AWS's published price lists for EBS and S3
(`b0.p.awsstatic.com` metered unit maps, US East (N. Virginia)), and the AWS VPC, EKS and Secrets Manager pricing
pages.
