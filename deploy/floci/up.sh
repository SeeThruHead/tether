#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker build -q -t tether/floci-debian:13 -f base-image.Dockerfile . >/dev/null
docker rm -f floci >/dev/null 2>&1 || true
docker run -d --name floci --restart unless-stopped --network host --privileged --pid host \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$PWD/catalog.yaml:/etc/floci/catalog.yaml:ro" \
  -e FLOCI_SERVICES_EC2_IMAGE_CATALOG_PATH=/etc/floci/catalog.yaml \
  -e FLOCI_SERVICES_EC2_CONTAINER_IPS_ROUTABLE=true \
  -e FLOCI_NETWORK_SECURITY_GROUP_ENFORCEMENT_ENABLED=true \
  floci/floci:2.4.0 >/dev/null
key="$HOME/.local/state/tether/aws/box-key"
mkdir -p "$(dirname "$key")"
[ -f "$key" ] || ssh-keygen -q -t ed25519 -N '' -C tether-box -f "$key"
echo "floci is up on http://127.0.0.1:4566; source deploy/floci/env.sh before aws-demo or aws-e2e"
