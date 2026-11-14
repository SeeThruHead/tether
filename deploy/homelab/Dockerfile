FROM docker:28-cli AS docker

FROM oven/bun:1.3.12-debian
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
ARG APT_MIRROR=""
RUN { [ -z "$APT_MIRROR" ] || sed -i "s#http://deb.debian.org#$APT_MIRROR#g" /etc/apt/sources.list.d/debian.sources; } \
  && apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates openssl openssh-client git \
  && rm -rf /var/lib/apt/lists/*
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --filter '@tether/server' --filter '@tether/console' --filter '@tether/provisioner-server' \
  && bun run --cwd tether/apps/console build
ARG REVISION=dev
ENV TETHER_REVISION=$REVISION HOME=/data
USER bun
WORKDIR /app/tether/apps/server
CMD ["bun", "tools/server.ts"]
