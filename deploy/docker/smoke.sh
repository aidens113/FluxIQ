#!/usr/bin/env bash
# Smoke test of a built FluxIQ Core image, as .github/workflows/deploy.yml runs it:
#
#   deploy/docker/smoke.sh <image> <self-hosted|service>
#
# First checks that the image refuses to start on a settings file naming the
# local profile (and on one naming none). Then starts the image the way the
# compose files do (read-only root, tmpfs at /tmp and Next's cache, a fresh
# /data volume, non-root, a settings file at FLUXIQ_SETTINGS_FILE naming the
# profile), waits until Docker reports it healthy, then checks:
#   - /api/health and /api/ready answer 200;
#   - discovery (/.well-known/fluxiq) names the profile and the wss gateway URL
#     derived from the public origin;
#   - the process is not root and the root filesystem refuses writes;
#   - the client gateway refuses an upgrade from an Origin not on its allowlist;
#   - service only: a provisioning round trip (createAccount, then getAccount)
#     through the private listener, with the operator command line inside the
#     container and a token generated for this run.
# Needs docker, curl and openssl; JSON is read by node inside the image, so
# nothing else is installed on the machine. Runs under Git Bash on Windows too
# (docker arguments are kept from MSYS path conversion, and the secrets folder
# is handed to Docker as a Windows path). Every secret it uses is generated
# here, lives in a temporary directory, and is removed on exit; nothing is
# printed. SMOKE_LABEL (key=value), when set, labels the container and the
# volume it creates.

set -euo pipefail

image="${1:?usage: smoke.sh <image> <self-hosted|service>}"
profile="${2:?usage: smoke.sh <image> <self-hosted|service>}"
case "$profile" in
  self-hosted|service) ;;
  *) echo "profile must be self-hosted or service" >&2; exit 2 ;;
esac

# Git Bash rewrites arguments that look like POSIX paths (/tmp, /data) into
# Windows ones; docker must receive them as written.
docker() { MSYS_NO_PATHCONV=1 command docker "$@"; }
host_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

name="fluxiq-smoke-${profile}-$$"
volume="${name}-data"
secrets="$(mktemp -d)"
secrets_host="$(host_path "$secrets")"
panel_port="${SMOKE_PANEL_PORT:-13000}"
gateway_port="${SMOKE_GATEWAY_PORT:-14777}"
origin="https://fluxiq.example.org"

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ] && docker container inspect "$name" >/dev/null 2>&1; then
    echo "--- container log (${name}) ---"
    docker logs "$name" 2>&1 | tail -n 200 || true
  fi
  docker rm --force "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  rm -rf "$secrets"
  exit "$status"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

label_args=()
if [ -n "${SMOKE_LABEL:-}" ]; then label_args=(--label "$SMOKE_LABEL"); fi

# Secrets the container reads as uid 1000 (the image's `node` user).
openssl rand -hex 32 > "$secrets/provisioning-token"
openssl rand -hex 24 > "$secrets/setup-code"
chmod 0444 "$secrets/provisioning-token" "$secrets/setup-code"

# The settings file: Core reads every server setting from it, never from the
# environment. A service also opens its provisioning listener.
provisioning=""
if [ "$profile" = "service" ]; then
  provisioning=', "provisioning": { "tokenFile": "/run/secrets/provisioning_token", "listen": "0.0.0.0:4780" }'
fi
cat > "$secrets/settings.json" <<SETTINGS
{ "version": 1, "settings": { "server": {
  "profile": "${profile}", "publicOrigin": "${origin}", "setupCodeFile": "/run/secrets/setup_code",
  "gateway": { "host": "0.0.0.0", "port": 4777, "allowedOrigins": ["moz-extension://*"] }${provisioning}
} } }
SETTINGS
printf '{ "version": 1, "settings": { "server": { "profile": "local" } } }\n' > "$secrets/local.json"
printf '{ "version": 1, "settings": { "budgetUsd": 1 } }\n' > "$secrets/unset.json"
chmod 0444 "$secrets/settings.json" "$secrets/local.json" "$secrets/unset.json"

# The image refuses to serve the local profile: a settings file naming it, or
# naming no profile (unset is local), stops the container before the server.
for refused in local unset; do
  if output="$(docker run --rm "${label_args[@]}" --read-only --tmpfs /tmp \
      --env FLUXIQ_SETTINGS_FILE=/run/secrets/fluxiq_settings \
      --volume "$secrets_host/${refused}.json:/run/secrets/fluxiq_settings:ro" "$image" 2>&1)"; then
    fail "the image started with server.profile ${refused}"
  fi
  case "$output" in
    *"FluxIQ will not start"*) echo "Refused server.profile ${refused}" ;;
    *) fail "the image stopped on server.profile ${refused} without its refusal" ;;
  esac
done

docker volume create "${label_args[@]}" "$volume" >/dev/null
run_args=(
  --detach --name "$name" "${label_args[@]}"
  --read-only --tmpfs /tmp --tmpfs /app/apps/web/.next/cache
  --volume "$volume:/data"
  --publish "127.0.0.1:${panel_port}:3000"
  --publish "127.0.0.1:${gateway_port}:4777"
  --env "FLUXIQ_SETTINGS_FILE=/run/secrets/fluxiq_settings"
  --volume "$secrets_host/settings.json:/run/secrets/fluxiq_settings:ro"
  --volume "$secrets_host/setup-code:/run/secrets/setup_code:ro"
  # Check health every few seconds here instead of the image's 30, so the
  # smoke does not idle; the command itself is the image's.
  --health-interval 5s
)
if [ "$profile" = "service" ]; then
  run_args+=(
    # A service names its instance; its discovery document refuses to answer without one.
    --env "FLUXIQ_INSTANCE_ID=fluxiq-image-smoke"
    --volume "$secrets_host/provisioning-token:/run/secrets/provisioning_token:ro"
  )
fi

echo "Starting ${image} as ${profile}"
docker run "${run_args[@]}" "$image" >/dev/null

# Wait for Docker's own health verdict. A container that stops or turns
# unhealthy fails at once; the workflow's job timeout bounds the whole run.
while :; do
  state="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name")"
  case "$state" in
    "running healthy") break ;;
    "running starting") sleep 2 ;;
    *) fail "container is '${state}', not running and healthy" ;;
  esac
done
echo "Healthy"

base="http://127.0.0.1:${panel_port}"
expect_status() {
  local want="$1" path="$2" got
  got="$(curl --silent --output /dev/null --write-out '%{http_code}' "${base}${path}")"
  [ "$got" = "$want" ] || fail "${path} answered ${got}, expected ${want}"
  echo "${path}: ${got}"
}

expect_status 200 /api/health
# Health turns green before the runtime finishes starting; ready may lag.
until [ "$(curl --silent --output /dev/null --write-out '%{http_code}' "${base}/api/ready")" = "200" ]; do
  [ "$(docker inspect --format '{{.State.Status}}' "$name")" = "running" ] || fail "container stopped before it was ready"
  sleep 2
done
echo "/api/ready: 200"

discovery="$(curl --silent --fail "${base}/.well-known/fluxiq")" || fail "discovery did not answer 200"
# One field of the discovery document, read by the image's own node.
field() { printf '%s' "$discovery" | docker exec --interactive "$name" node --input-type=module --eval "let t='';for await (const c of process.stdin) t+=c;const v=JSON.parse(t)$1;process.stdout.write(String(v))"; }
[ "$(field '.instance.profile')" = "$profile" ] || fail "discovery does not name the ${profile} profile"
[ "$(field '.gatewayUrl')" = "wss://fluxiq.example.org/client" ] || fail "discovery does not advertise wss://fluxiq.example.org/client"
echo "Discovery: ${profile}, wss gateway advertised"

[ "$(docker exec "$name" id -u)" != "0" ] || fail "the server runs as root"
if docker exec "$name" sh -c 'touch /app/smoke-write' >/dev/null 2>&1; then fail "the root filesystem accepted a write"; fi
docker exec "$name" sh -c 'touch /data/.smoke-write && rm /data/.smoke-write' || fail "/data is not writable by the server"
echo "Non-root; root filesystem read-only; /data writable"

# An Origin outside the allowlist must not get a WebSocket. The bound only
# matters if the gateway wrongly accepts (an accepted socket stays open).
upgrade="$(curl --silent --http1.1 --max-time 10 --output /dev/null --write-out '%{http_code}' \
  --header 'Connection: Upgrade' --header 'Upgrade: websocket' \
  --header 'Sec-WebSocket-Version: 13' --header "Sec-WebSocket-Key: $(openssl rand -base64 16)" \
  --header 'Origin: https://not-allowed.example' \
  "http://127.0.0.1:${gateway_port}/client" || true)"
[ "$upgrade" != "101" ] || fail "the gateway accepted an Origin outside its allowlist"
echo "Gateway refused a foreign Origin (${upgrade})"

if [ "$profile" = "service" ]; then
  # The accounts command finds the listener from its own environment, not the settings file.
  cli=(docker exec --env FLUXIQ_PROVISIONING_LISTEN=0.0.0.0:4780 --env FLUXIQ_PROVISIONING_TOKEN_FILE=/run/secrets/provisioning_token
    "$name" node /app/packages/fluxiq/dist/platform/provisioning/cli/main.js accounts)
  "${cli[@]}" createAccount --email smoke@example.org --display-name "Image smoke" --policy FluxIQUserAccess --workspace new >/dev/null \
    || fail "createAccount over the provisioning listener failed"
  "${cli[@]}" getAccount --email smoke@example.org >/dev/null \
    || fail "getAccount over the provisioning listener failed"
  echo "Provisioning round trip: createAccount, getAccount"
fi

# A clean stop: SIGTERM, the drain, then exit 0 (a kill after the grace
# period would be 137).
docker stop --time 60 "$name" >/dev/null
exit_code="$(docker inspect --format '{{.State.ExitCode}}' "$name")"
[ "$exit_code" = "0" ] || fail "SIGTERM did not stop the server cleanly (exit code ${exit_code})"
echo "Stopped cleanly on SIGTERM: exit code 0"
echo "PASS: ${image} (${profile})"
