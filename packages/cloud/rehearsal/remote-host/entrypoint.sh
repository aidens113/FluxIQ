#!/bin/sh
# Starts sshd with a host key made for this container and the one public key
# allowed in (FLUXIQ_REHEARSAL_AUTHORIZED_KEY), then hands over to the Docker
# engine's own entrypoint.
set -eu
if [ -z "${FLUXIQ_REHEARSAL_AUTHORIZED_KEY:-}" ]; then
  echo "FLUXIQ_REHEARSAL_AUTHORIZED_KEY is not set: no key could sign in." >&2
  exit 1
fi
[ -f /etc/ssh/ssh_host_ed25519_key ] || ssh-keygen -q -t ed25519 -N "" -f /etc/ssh/ssh_host_ed25519_key
printf '%s\n' "$FLUXIQ_REHEARSAL_AUTHORIZED_KEY" > /etc/ssh/authorized_keys/fluxiq
chmod 0644 /etc/ssh/authorized_keys/fluxiq
/usr/sbin/sshd
exec dockerd-entrypoint.sh "$@"
