# A rehearsal "remote" Linux host for @fluxiq/cloud's remote driver: Docker
# Engine (Docker-in-Docker) and sshd in one container, on this machine. The
# remote driver reaches it exactly as it reaches a real server: the system
# ssh, a key, a strict known_hosts entry, an account allowed to run docker.
# Built and run by packages/cloud/rehearsal/remote-host/remote-host.ts, which
# labels the image, container and volume com.fluxiq.cloud.project=<project>.
#
# It must run --privileged (a Docker engine inside a container). That is a
# rehearsal's shape only; a real server runs Docker itself.

ARG DIND_IMAGE=docker:29-dind
FROM ${DIND_IMAGE}

# openssh-server: sshd. tar: the bundle arrives as a tar archive on ssh's
# standard input (busybox's tar would do; GNU tar is what servers have).
RUN apk add --no-cache openssh-server tar \
  && (getent group docker >/dev/null || addgroup -S docker) \
  && adduser -D -s /bin/sh -G docker fluxiq \
  && sed -i 's/^fluxiq:!/fluxiq:*/' /etc/shadow \
  && mkdir -p /srv/fluxiq /etc/ssh/authorized_keys \
  && chown fluxiq:docker /srv/fluxiq

COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /usr/local/bin/rehearsal-entrypoint.sh
RUN chmod 0755 /usr/local/bin/rehearsal-entrypoint.sh

EXPOSE 22
ENTRYPOINT ["rehearsal-entrypoint.sh"]
CMD []
