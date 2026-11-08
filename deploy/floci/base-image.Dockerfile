FROM debian:13
ENV container=docker
RUN apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends systemd systemd-sysv openssh-server sudo ca-certificates curl iproute2 procps && \
    useradd -m -s /bin/bash -G sudo admin && echo 'admin ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/admin && \
    systemctl enable ssh && mkdir -p /root/.ssh && chmod 700 /root/.ssh && \
    rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
