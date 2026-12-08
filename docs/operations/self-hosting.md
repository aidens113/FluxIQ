# Self-Hosting

How to build, run and look after FluxIQ Core on a server of your own: the
container image, the example Compose deployments with Caddy in front, the
settings, DNS and TLS, backups, upgrades, restores, and the private
provisioning listener a sign-up site uses. The design behind it is the hosted
production plan's "Target Topology", "Gateway Transport Over The Internet",
"Deployment And Operations" and "Security" sections
([plan](../working/hosted-production-plan.md)).

Nothing here contains a secret, and nothing you follow it with should put one
in a file the repository tracks, in an image, or in a log.

To build and tear down the whole service deployment (Core, Caddy, and locally Mailpit and stripe-mock) from one config file, use `fluxiq-cloud` from `packages/cloud`: [Cloud Platform](../architecture/cloud-platform.md).

## What Runs Where

One container runs Core: the panel and its API on port 3000 and the client
gateway (the WebSocket that environment clients connect to) on port 4777, in
one Node process. Caddy runs beside it, terminates TLS on 443, sends `/client`
to the gateway and everything else to the panel. Only Caddy publishes ports. The
server never touches the environment itself. A client runs beside it (an app
on a person's own device, an Android driver, a desktop agent)
and does every action there. Each is one client among several.

```text
SDK program, chat, panel --https--> Caddy :443 --other---> fluxiq:3000 (panel, API, /connect)
environment client ------https, wss--> Caddy :443 --/client--> fluxiq:4777 (gateway, plain ws)
sign-up site backend --http, private network--> fluxiq:<private address>:4780 (service only)
```

One image serves every profile; `FLUXIQ_PROFILE` chooses:

| Profile | For | What changes |
| --- | --- | --- |
| `local` | One person on their own machine | Loopback, no TLS, first start keeps the loopback `admin` account. Not for a container reachable from a network |
| `self-hosted` (image default) | One owner, optionally a few administrators, on a server they run | Requires a public origin; the first owner is claimed with a setup code; single tenancy |
| `service` | A multi-user service whose accounts a separate sign-up site creates | https origin required; a workspace per user; the provisioning listener |

The image defaults to `self-hosted` rather than `local`, so a container started
with a forgotten setting fails closed (it never becomes ready) instead of
opening with a default account.

## Files

| Path | What it is |
| --- | --- |
| `deploy/docker/Dockerfile` | The image: a Node 22 build stage and a non-root runtime stage |
| `deploy/docker/healthcheck.mjs` | The image's `HEALTHCHECK` (`/api/health`) |
| `deploy/docker/smoke.sh` | The image smoke test CI runs; runs anywhere Docker does |
| `deploy/compose/self-hosted.compose.yml` | Core and Caddy, `self-hosted` |
| `deploy/compose/service.compose.yml` | Core and Caddy, `service`, with the private provisioning network |
| `deploy/caddy/Caddyfile.example` | Caddy: TLS, the WebSocket route, the client address |
| `deploy/env/*.env.example` | The settings you fill in (no secrets) |
| `deploy/secrets/` | Where secret files go on the server (git ignores its contents) |
| `.github/workflows/deploy.yml` | Image build and smoke on demand; the deploy job is switched off |

## Build The Image

From the repository root, on a machine with Docker:

```sh
docker build -f deploy/docker/Dockerfile -t fluxiq-core:local .
```

The build stage installs the workspace with pnpm, builds Core's libraries and
then the panel exactly as `pnpm build` does, with `FLUXIQ_WEB_STANDALONE=1` so
Next writes a standalone server (`apps/web/next.config.ts`). The panel build
fails if it compiled Core from source instead of its built `dist`
(`scripts/web-build/identity/`). The image has no git, so the build cache runs
every step without caching. `sqlite3` is built for Linux in the same base image
the runtime uses.

The runtime stage holds only the standalone server, its static files and the
client gateway bundle. Core is in the standalone output once, at
`/app/packages/fluxiq`: the panel's server and the gateway bundle both import
`fluxiq` through Node and resolve that one copy, and the operator command line
runs from it too. The image build refuses a second copy
(`deploy/docker/one-core.mjs`), and the panel build refuses traces that would
leave Core out (`apps/web/scripts/core-trace/`). It runs as the `node` user, and `/data` is the only path that user can
write. `.dockerignore` keeps `.fluxiq`, every `.env` file, `deploy/env`,
`deploy/secrets`, `node_modules`, build output, test runs and worktrees out of
the build context.

For a release, pin the base image by digest
(`--build-arg NODE_IMAGE=node:22-trixie-slim@sha256:<digest>`) and Caddy's
the same way (`CADDY_IMAGE`).

To check the build before a release, run the smoke test against the image:

```sh
bash deploy/docker/smoke.sh fluxiq-core:local self-hosted
bash deploy/docker/smoke.sh fluxiq-core:local service
```

It starts the image with a read-only root, waits for Docker's health verdict,
and checks health, readiness, discovery, that it is not root, that the root
filesystem refuses writes, that the gateway refuses a foreign Origin, and on
`service` a provisioning round trip on the private listener. Every secret it
uses is generated for the run and removed afterwards.

## Server And DNS

Any Linux VM with Docker Engine and the Compose plugin. Scale vertically first.

1. Point the panel's host name at the server: an `A` record (and `AAAA` if the
   server has IPv6), for example `fluxiq.example.org`.
2. Open TCP 80 and 443, and UDP 443 for HTTP/3. Port 80 answers the
   certificate authority's challenge and redirects to https. Leave 3000, 4777
   and 4780 closed: Compose never publishes them.
3. Caddy obtains and renews the certificate itself once DNS resolves to the
   server. Its certificates live in the `caddy-data` volume.

## Run: Self-Hosted

```sh
cp deploy/env/self-hosted.env.example deploy/env/self-hosted.env
# edit deploy/env/self-hosted.env
docker compose -f deploy/compose/self-hosted.compose.yml up -d --build
```

Set at least:

- `FLUXIQ_PUBLIC_ORIGIN`: `https://<your host>`, no path. Sign-in, the
  connect flow and the session cookie (`__Host-fluxiq_session`) are bound to
  it, and the gateway URL a client is given is derived from it
  (`wss://<your host>/client`).
- `FLUXIQ_SITE_ADDRESS`: the same host name, for Caddy.
- `ACME_EMAIL`: where the certificate authority writes.
- `FLUXIQ_CLIENT_GATEWAY_ALLOWED_ORIGINS`: the browser origins the gateway
  admits, comma separated. Only a client that runs in a browser sends an
  Origin, so this is where a browser extension is admitted; a native client
  (an SDK program, an Android driver) sends none and is admitted by the
  rules in [Client gateway transport](../integrations/client-gateway-websocket.md#origin-allowlist).
  For a browser extension: `chrome-extension://<id>` for each Chrome and Edge
  build (their ids differ) and `moz-extension://*` for Firefox (ids are
  per-install). A gateway reachable from a network refuses to start without a
  valid entry, and refuses any entry outside that grammar (wildcards other than
  `moz-extension://*`, paths, `null`). The example's `<...>` entries are
  refused until you replace them.

The compose file fixes `FLUXIQ_PROFILE=self-hosted`, `FLUXIQ_ROOT=/data` and
`FLUXIQ_TRUST_PROXY=true`. Trusting the proxy is safe only because nothing but
Caddy can reach the container: Caddy replaces any `X-Forwarded-For` a client
sends with the address it sees, and Core reads the rightmost entry. If you put
another proxy or a CDN in front of Caddy, configure Caddy's `trusted_proxies`
for it (see the Caddyfile's comments).

The container runs with a read-only root, `/data` as its only writable volume,
tmpfs at `/tmp` and Next's cache, all capabilities dropped and
`no-new-privileges`. Caddy starts once Core reports healthy.

### Claim The Owner

On first start Core writes a one-time setup code to
`/data/.fluxiq/security/setup-code` and logs that file's path, never the code.
Read it on the server and use it at `https://<your host>/setup`:

```sh
docker compose -f deploy/compose/self-hosted.compose.yml exec fluxiq cat /data/.fluxiq/security/setup-code
```

To choose the code yourself instead, mount a file holding it (at least 16
characters) and set `FLUXIQ_SETUP_CODE_FILE` to its path in the container, as
the service compose file does. Once the owner is claimed the code is no longer
read, and a generated code file is removed.

### Connect A Client

Keys, settings and projects live in the panel at `https://<your host>`. Every
client points at that one address and shows what is happening. FluxNodes are the
only way to use the server, and `@fluxiq/sdk` is how a program reaches them.

An SDK program names the server with `url` and proves who it is with a
credential. See [connecting to servers](../fluxnodes/examples/connecting-to-servers.md)
for each kind and [SDK: connecting to a server](../fluxnodes/reference/sdk-connect.md)
for every rule. A short complete example:

```ts
import { FluxIQ } from "@fluxiq/sdk";

const fluxiq = await FluxIQ.connect({
  url: "https://fluxiq.example.org",
  credential: { type: "api-key", key: process.env["MY_FLUXIQ_KEY"] ?? "" }
});
```

- `url` must be `https://` for any host that is not this computer, unless you
  pass `allowUnencryptedConnection: true` for a network you trust (never with an
  API key).
- Node's `@fluxiq/sdk` can also find the server and key for you, in this order:
  the `apiKey`, `keyFile` or `profile` option, then `FLUXIQ_KEY`,
  `FLUXIQ_KEY_FILE` and `FLUXIQ_KEY_PROFILE`, then the `profile` in the
  project's `fluxiq.config.json`, then the `[default]` profile of
  `~/.fluxiq/credentials`. The address comes from `url`, then
  `FLUXIQ_ENDPOINT`, then that profile.
- In a browser, import `@fluxiq/sdk/client`, which adds none of the Node
  conveniences. A page the panel serves can use
  `{ type: "panel-session" }` and the panel's own cookie.
- A client that was paired (any client app, an environment client) uses
  `{ type: "paired-client", token }`. A person approves the pairing in the
  panel.

An environment client (a program that hosts an environment and acts on it)
connects to the gateway over `wss://<your host>/client` through
`createEnvironmentClient`. For a plain `ws:` address on a trusted local network
only, it has an `allowUnencryptedConnection` option; see
[Client gateway transport](../integrations/client-gateway-websocket.md).

The browser extension discovers the server at
`https://<your host>/.well-known/fluxiq`, obtains consent in a normal tab and
connects to the gateway over `wss`. Its extension-side initiation and tab
observer are still being integrated; endpoint discovery alone does not prove
the installed extension supports this flow. Existing local/self-hosted
pairing remains available, and the extension origin must be admitted by
`FLUXIQ_CLIENT_GATEWAY_ALLOWED_ORIGINS`.

New discovery documents explicitly publish `connect.flows`. Clients may
start hosted PKCE only when `authorizationCodePkce` is true; it is advertised
only for service mode with the gateway enabled. `referenceCode` stays false
until that flow exists. `gatewayReferencePairing` separately advertises the
existing local/self-hosted gateway pairing when its gateway is enabled; it
is false for service deployments. A legacy document without these flags is unknown,
not proof that its listed connection URLs are implemented.

## Run: Service

```sh
cp deploy/env/service.env.example deploy/env/service.env
# edit deploy/env/service.env
openssl rand -hex 32 > deploy/secrets/provisioning-token
openssl rand -hex 24 > deploy/secrets/setup-code
sudo chown 1000:1000 deploy/secrets/provisioning-token deploy/secrets/setup-code
sudo chmod 0400 deploy/secrets/provisioning-token deploy/secrets/setup-code
docker compose -f deploy/compose/service.compose.yml up -d --build
```

The settings are the self-hosted ones (the origin must be https) plus, when
there is a sign-up site, `FLUXIQ_SIGN_UP_URL`. The compose file fixes the
profile, the data root, proxy trust, and the provisioning listener's address,
source ranges and token file. Running the `service` profile for customers or
other third parties needs a commercial licence
([COMMERCIAL-LICENSING.md](../../COMMERCIAL-LICENSING.md),
[Licensing](../legal/licensing.md)).

A new install has no login at all until its owner is claimed: the web panel
starts every identity store empty, tenant workspaces included, and the one-time
setup code is the only way in. First-time service setup creates an
administrator in a new personal workspace. An install created before this
still holds the old `admin`/`admin` login until setup retires it. Setup grants
no primary-workspace or platform-wide authority. Operator provisioning remains on the private
listener below. Self-hosted setup retains its single-workspace owner policy.

## The Provisioning Listener

A sign-up site creates accounts by calling Core's provisioning operations
(`createAccount`, `getAccount`, `sendWelcome`, `setPolicies`, and the rest) on
a private HTTP listener. No password ever crosses it. It starts only on the
`service` profile and only when `FLUXIQ_PROVISIONING_TOKEN_FILE` is set; then:

- `FLUXIQ_PROVISIONING_LISTEN` (`host:port`, an IP literal or `localhost`) is
  required, and the panel's and gateway's ports are refused, because the proxy
  routes those to the internet. The service compose file binds the container's
  own address on the internal `fluxiq-provisioning` network
  (`172.31.250.10:4780` by default).
- `FLUXIQ_PROVISIONING_ALLOWED_CIDRS` lists the source ranges admitted; every
  entry must be loopback or private. The compose file admits only the
  provisioning network's subnet (`172.31.250.0/24` by default). Change both
  defaults with `FLUXIQ_PROVISIONING_SUBNET` and `FLUXIQ_PROVISIONING_ADDRESS`
  in the shell or a `.env` beside the compose file if that range is taken on
  the host.
- The token file holds one token, or two while rotating, one per line, each at
  least 32 bytes. Core keeps only their SHA-256 digests. The sign-up backend
  sends the token as a bearer token.

The network is `internal`: it has no route to the internet or the host. Your
sign-up backend joins it from its own compose project:

```yaml
networks:
  fluxiq-provisioning:
    external: true
```

and calls `http://172.31.250.10:4780` (or your address). Caddy is not on that
network and has no route to the listener.

**Rotating the token.** Add the new token as a second line, restart Core
(`docker compose ... restart fluxiq`), switch the sign-up backend to it, then
remove the old line and restart again.

**From the command line.** The operator command runs the same operations
through the listener from inside the container. Without the listener variables
it would open the data itself, which is refused while the server runs ("One
Server Per Data Volume" below):

```sh
docker compose -f deploy/compose/service.compose.yml exec fluxiq \
  node /app/packages/fluxiq/dist/platform/provisioning/cli/main.js accounts --help
```

## The Sign-Up Page

Core can take sign-ups itself at `<origin>/signup`, so a website only links
there instead of running a backend on the provisioning network. It is off by
default. `FLUXIQ_SIGNUP=open` turns it on, and only on the `service` profile,
where each sign-up gets its own personal workspace. On `local` and
`self-hosted` it stays off whatever the value, because a sign-up there would
join the one shared workspace. Any value other than `off` or `open` refuses
to start. While it is off, `/signup` and `/signup/submit` answer 404.

The page asks for an email, a display name and acceptance of the terms. It
calls the same provisioning service as the listener, inside the server, not
over the listener's port. The new account is pending: it has no password and
an unverified email, it administers a new personal workspace
(`FluxIQAdministratorAccess`), and the terms version the person accepted is
recorded on it. Core then sends the welcome email through the configured
sender (`FLUXIQ_EMAIL_SENDER`). The link opens `/welcome`, which verifies the
address, sets the password and signs the person in. It lasts 24 hours.

The answer is always "check your email", whether or not the address is
already in use, so the page cannot be used to find out who has an account. An
address that already has an account gets no second account. If its password
is set, it gets "you already have an account" with the sign-in and reset
links. If it was never activated, it gets a fresh welcome link.

Abuse controls:

- A post from another site is refused, by the same rule as the welcome and
  setup forms.
- Each normalised email may sign up at most 3 times per 15 minutes, so no one
  can flood an inbox.
- Each client address may sign up at most 10 times per 10 minutes. This limit
  needs `FLUXIQ_TRUST_PROXY=true` (the compose files set it), because the
  client address comes from the proxy.
- The counters are kept in memory for each server process.

The terms version shown is a constant in the web app
(`apps/web/src/app/signup/server/signupTermsVersion.ts`). Bump it when the
terms change. A form still showing the old version is then refused and asks
the person to reload.

## Settings Reference

Settings an operator usually sets; each is read from the container's
environment. The resolver is `packages/fluxiq/src/platform/profile/resolve/`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `FLUXIQ_PROFILE` | `self-hosted` in the image | `local`, `self-hosted` or `service`; anything else refuses to start |
| `FLUXIQ_PUBLIC_ORIGIN` | none (required off `local`) | The public origin; must be https on `service` |
| `FLUXIQ_CLIENT_GATEWAY_ALLOWED_ORIGINS` | none (required when reachable) | The browser origins the gateway admits (where a browser extension is admitted) |
| `FLUXIQ_PUBLIC_CLIENT_WS_URL` | `wss://<origin host>/client` | Overrides the gateway URL clients are told |
| `FLUXIQ_ROOT` | `/data` in the image | Where `.fluxiq` lives |
| `FLUXIQ_TRUST_PROXY` | `false`; `true` in the compose files | Read the client address from `X-Forwarded-For` |
| `FLUXIQ_DRAIN_SECONDS` | `30` off `local` | How long a stopping server lets work finish; keep `stop_grace_period` above it |
| `FLUXIQ_LOG_FORMAT` | `json` off `local` | `json` or `text` |
| `FLUXIQ_SETUP_CODE_FILE` | a generated code under `/data` | A file holding the owner setup code |
| `FLUXIQ_EMAIL_SENDER` | `file` (outbox under `/data`) | `none`, `file`, `file:<dir>` or `resend` |
| `FLUXIQ_EMAIL_FROM` | unset | Required verified sender address for `resend` |
| `FLUXIQ_EMAIL_API_KEY_FILE` | unset | Mounted Resend key file; mutually exclusive with `FLUXIQ_EMAIL_API_KEY` |
| `FLUXIQ_EMAIL_API_KEY` | unset | Alternative operator environment credential; never commit or expose |
| `FLUXIQ_INSTANCE_NAME` | `FluxIQ` | The name discovery gives a client |
| `FLUXIQ_SIGN_UP_URL` | none | Where a client sends someone without an account |
| `FLUXIQ_SIGNUP` | `off` | `open` serves Core's own sign-up page at `/signup` (`service` only; see The Sign-Up Page) |
| `FLUXIQ_WORKSPACE_IDLE_MS`, `FLUXIQ_WORKSPACE_CACHE_MAX` | 15 minutes, 100 | How long and how many workspaces stay loaded (`service`) |
| `FLUXIQ_CLIENT_GATEWAY_*` limits | 16 MiB frames, hello within 10 s, 50 messages/s, bursts of 200 off `local` | Gateway limits; see the resolver |
| `FLUXIQ_PROVISIONING_*` | off | The provisioning listener (above) |

The image also sets `HOSTNAME=0.0.0.0`, `PORT=3000`,
`FLUXIQ_CLIENT_GATEWAY_HOST=0.0.0.0`, `FLUXIQ_CLIENT_GATEWAY_PORT=4777` and
`FLUXIQ_GATEWAY_SERVER_MODULE`; leave them as they are.

## Customise The Panel

One deployment can show the panel customised for one use case: a brand and a
preset of screens. Both are read on the server, so there is no flash. Both are
settings, resolved in the usual order, lowest first: Core's default, the
settings file (`fluxiq.settings.json`, global values), the panel's workspace
(Settings, Branding, for an administrator). A client, a FluxNode or a run never
sets them.

```json
{
  "version": 1,
  "settings": {
    "panel": {
      "preset": "task-automation",
      "brand": { "name": "Acme Data", "logo": "https://cdn.example.org/acme.svg", "accent": "#0b5cad" }
    }
  }
}
```

`panel.brand.name` is the product name; `panel.brand.logo`
is an https address or a path on the panel's own origin that starts with a
single `/` (any other kind of address is refused); `panel.brand.accent` is a
six-digit hex colour that passes the contrast check on the panel's white
surfaces (a colour that is too light is refused with the contrast it has). The
file is checked when the server starts, and the panel checks the workspace's
values as they are saved, with the same plain messages. Settings, Branding
shows the value in use for each and whether the default, the file or the
workspace set it. The old `FLUXIQ_PANEL_PRESET` variable is gone.

**Branding** also comes from the product manifest a host module registers
(`FLUXIQ_HOST_MODULE`, `registerFluxIQPlatform(platform).setProduct(...)`),
which the settings above are laid over, value by value:
`name`, `shortName`, `assets.logo` (the mark, served at
`/product/assets/<name>` from the module's assets directory), `assets.favicon`
and `brand.light` (`primary`, `primaryHover`, `focus`). The panel maps the
accent onto its own tokens (`--accent`, `--accent-hover`, `--accent-text`,
`--accent-ink`, `--focus`); no other colour changes, and an accent that fails
the contrast check refuses the manifest at startup. With no product the panel
is stock FluxIQ: the name "FluxIQ" and the FluxIQ mark (`/fluxiq-mark.svg`).

**Presets** choose the screens and Settings tools a deployment lists, set with
`panel.preset` (default `full`; the file and the panel refuse an unknown name
with a message that lists the choices).

| Preset | Screens | Settings tools |
| --- | --- | --- |
| `full` | Home, Flows, Runs, Data, Security, Settings | all seven |
| `data-collection` | Home, Flows, Runs, Data, Security, Settings | Docs, Runtime |
| `task-automation` | Home, Flows, Runs, Security, Settings | Background Tasks, Production Runner, Docs, Runtime |

Home, Security and Settings are in every preset, so an administrator can always
reach sign-in, keys and settings. Branding and Compute, the Settings tools
about the panel itself, are in every preset. A hidden screen or tool is not only
unlinked: its route answers not found. The request filter that answers early
reads the settings file's preset only (it cannot reach a workspace's storage);
the shell, the Settings list and each page apply the workspace's value as well. A preset only hides; it grants nothing, and
permissions (IAM) are checked on every request as before.

## Secrets

The provisioning token and the setup code are files, mounted read-only into
the container (Compose `secrets`, under `/run/secrets/`). They are never
environment values, never in `deploy/env/*.env`, never in `.fluxiq`, an image
or a log, and never committed: `deploy/secrets/` ignores everything but its
`.gitignore`, and `.dockerignore` keeps it out of builds. The files must be
readable by uid 1000, the container's user. Users' model provider keys are
sealed under their own passwords inside `/data`; the server holds no platform
key.

## Health, Readiness And Logs

- `GET /api/health`: 200 while the process answers. The image's
  `HEALTHCHECK` uses it every 30 seconds.
- `GET /api/ready`: 200 once the runtime is initialized, the gateway is
  listening and the server is not draining; 503 with a one-word reason
  otherwise.
- `GET /.well-known/fluxiq`: the discovery document a client reads (the browser extension reads it today).

Logs go to standard output as JSON (`docker compose logs fluxiq`). Caddy keeps
no access log in the example, because request lines carry the connect flow's
query strings.

On `docker compose stop` or a deploy, Core receives SIGTERM, reports not
ready, drains the gateway's connections for up to `FLUXIQ_DRAIN_SECONDS`, and
exits. The compose files allow 45 seconds before Docker kills it.

## One Server Per Data Volume

Only one process serves a data root at a time: the web panel, `fluxiq dev`, or
the `accounts` command in offline mode while it runs. Each keeps a live view of
the data in memory (chats, permissions, paired clients), so a second process
writing the same volume would leave the first serving stale state. Scaling the
`fluxiq` service beyond one replica on one volume is therefore refused, not
supported.

**The claim.** Before it opens any storage, the server creates
`/data/.fluxiq.owner` (beside `.fluxiq`, never inside it). The file records an
opaque token, which server holds the root, its process id and start time, its
host and when it started. While it serves, the server touches the file every 5
seconds. On a clean stop (`docker compose stop`, a deploy) it removes the file.

**A second server is refused.** It exits with code 1 and a message naming the
holder, for example:

```text
Cannot start the web panel: the FluxIQ data at /data is already being served by fluxiq dev (process 41 on 3f2c9a1b7d10, since 2026-11-18T09:41:59.909Z).
Only one process may serve a data root at a time, because each keeps its own live view of the data and would not see the other's changes.
Stop that process first, or give this one a different data directory.
```

A refused panel stops; it never keeps listening half-started. The same holds
for any other startup failure, which is printed as `The FluxIQ web panel could
not start: <reason>` followed by its details.

**A crashed server's claim is taken back.** A server that was killed (or whose
container crashed) leaves the file behind. The next server reclaims it on its
own:

- On the same host, it checks the recorded process: if that process is gone, or
  its id now belongs to a process started later, the claim is taken over at
  once.
- From another host or container (a container recreated after a crash has a new
  hostname and no machine id), or when the process cannot be checked, the new
  server watches the file for 20 seconds. If nobody touched it, the claim was
  abandoned and is taken over; if it is still being renewed, the holder is alive
  and the new server is refused ("It kept renewing its claim while this process
  watched..."). Only a change of the file's time is observed, so clocks that
  disagree between hosts do not matter.

So an upgrade, a restart and a crash followed by `docker compose up` all start
without anyone deleting a file; at worst the new container waits 20 seconds.
The same applies to a restored backup that happened to contain a stale claim.

**A frozen holder steps down.** If a server is paused for longer than 20 seconds
(a suspended VM, a debugger) and another server takes the root in that time, the
first one finds its token gone at its next renewal and exits:

```text
FluxIQ stopped the web panel: another process has taken over the FluxIQ data at /data.
This process stopped renewing its claim for longer than 20 seconds (it was paused or frozen), so the claim counted as abandoned.
It exits so that only one process serves the data.
```

**Offline accounts.** `accounts` without the provisioning listener opens the
data itself, so it holds the claim for the length of its command. While a server
serves the volume it is refused and says how to use the live server instead:

```text
Offline mode refused: the FluxIQ data at /data is being served by the web panel (process 1 on 3f2c9a1b7d10, since 2026-11-18T08:24:37.268Z).
An offline change would not reach that server, which keeps acting on the accounts and permissions it last read.
Run the command against the live server instead: leave out --offline and set FLUXIQ_PROVISIONING_LISTEN (host:port) and FLUXIQ_PROVISIONING_TOKEN_FILE to that server's private provisioning listener.
If the server has no provisioning listener (`fluxiq dev` has none), stop it and run the command again.
```

On the self-hosted profile, which has no listener, stop `fluxiq` first, run
the command in a one-off container (`docker compose run --rm fluxiq node
/opt/fluxiq-gateway-runtime/dist/platform/provisioning/cli/main.js accounts ...`),
then start `fluxiq` again.

## Backups

Everything Core keeps is in the `fluxiq-data` volume (`fluxiq_fluxiq-data` for
the self-hosted project, `fluxiq-service_fluxiq-data` for the service one):
accounts, sessions, policies, workspaces, Flows, recordings, sealed keys and
the audit. Back it up while Core is stopped, so every SQLite database is
consistent:

```sh
compose="docker compose -f deploy/compose/self-hosted.compose.yml"
$compose stop fluxiq
docker run --rm -v fluxiq_fluxiq-data:/data:ro -v "$PWD/backups:/backup" \
  busybox tar czf "/backup/fluxiq-$(date +%Y%m%d-%H%M%S).tar.gz" -C /data .
$compose start fluxiq
```

A backup holds account data and users' sealed keys: encrypt it before it
leaves the server, keep it off the server, and test a restore. Caddy's
`caddy-data` volume (certificates) can be recreated and does not need a backup.

## Upgrade

1. Back up (above).
2. Get the new release: `git pull` and rebuild (`up -d --build`), or set
   `FLUXIQ_IMAGE` to the new image and `docker compose pull`.
3. `docker compose -f deploy/compose/<file> up -d`. Compose stops the old
   container with SIGTERM (the drain), starts the new one, and Caddy keeps
   serving.
4. Check `https://<your host>/api/ready` answers 200.

Storage changes are forward-only. Core never migrates storage implicitly: a
data root that needs a migration fails startup without being changed, and the
release says how to migrate it ([Data And State](data-and-state.md), "Storage
Migration"). To go back to the previous release, restore the backup taken in
step 1 and run the previous image.

## Restore

```sh
compose="docker compose -f deploy/compose/self-hosted.compose.yml"
$compose stop fluxiq
docker run --rm -v fluxiq_fluxiq-data:/data -v "$PWD/backups:/backup:ro" \
  busybox sh -c 'rm -rf /data/..?* /data/.[!.]* /data/* && tar xzf /backup/<backup file> -C /data && chown -R 1000:1000 /data'
$compose start fluxiq
```

Restore into a stopped server only, and with the image version that wrote the
backup or a newer one.

## Running Without Compose

```sh
docker run -d --name fluxiq --read-only --tmpfs /tmp --tmpfs /app/apps/web/.next/cache \
  -v fluxiq-data:/data --env-file deploy/env/self-hosted.env \
  -e FLUXIQ_TRUST_PROXY=true --network <the proxy's network> fluxiq-core:local
```

Publish 3000 and 4777 only to a proxy that terminates TLS and replaces
`X-Forwarded-For`; without such a proxy, leave `FLUXIQ_TRUST_PROXY` unset.

## SDK Keys

Set `FLUXIQ_INSTANCE_ID` to a stable unique deployment identifier before
starting a service deployment. Service discovery refuses to publish without
it; local/self-hosted discovery retains legacy compatibility. Discovery publishes this identifier; signed proofs bind
to the configured public origin and this identifier. Keep it unchanged
across restarts and replicas. Changing it invalidates cached proof audiences.

The panel's authenticated `GET/POST/DELETE /api/keys` manages the signed-in
person's keys in their default workspace. POST accepts only a `publicKey`
containing canonical base64url Ed25519 SPKI; DELETE accepts only `keyId`.
Private keys stay with the SDK user. `POST /api/keys/session` exchanges a
registered key's signed proof for a short bearer session. Registration is
never implicit in a proof. The service rechecks account/membership eligibility
and key revocation when authenticating a bearer. Local/self-hosted users
retain their single-workspace mode without a cloud subscription.

Key authentication is distinct from resource authorization and paid cloud
admission. These endpoints alone do not enable hosted FluxNode execution.
The database under `platform/keys.sqlite` stores public keys, token digests
and replay protection; include it in encrypted backups. Do not log proofs,
bearers or private key files. A production deployment must complete tenant
routing and execution acceptance before offering SDK cloud runs.

## Production Email

Select `FLUXIQ_EMAIL_SENDER=resend` explicitly and set `FLUXIQ_EMAIL_FROM`
to an address on a domain verified with Resend. Supply the API key using a
read-only mounted file named by `FLUXIQ_EMAIL_API_KEY_FILE`, or the secret
environment variable `FLUXIQ_EMAIL_API_KEY`, never both. Compose operators
must add that secret mount; naming a path does not mount it. Local installs
continue to use the file outbox unless another sender is selected.

The adapter uses Resend's [send-email endpoint](https://resend.com/docs/api-reference/emails/send-email)
over HTTPS. It refuses redirects and reports failures without including
provider responses or credentials. A successful response means provider
acceptance, not confirmed mailbox delivery. Tests simulate the provider;
production DNS, domain verification and delivery still need operator validation.

Callers may supply a stable `deliveryId` for retries of the same logical
message. The adapter hashes it into Resend's
[idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys),
whose provider retention is 24 hours. New logical messages need new IDs.
This transport does not provide a durable delivery queue; provisioning's
existing failure reporting remains in effect, and an outbox dispatcher is
required before claiming reliable retry delivery.

## Service Workspace Credentials

The web service profile now provisions separate personal workspaces and uses
one private `platform/browser-trust.sqlite` authority at the platform root.
Each gateway receives a workspace-scoped store; a stale writer cannot replace
newer trust or move a credential to another workspace. Local and self-hosted
profiles retain the existing local trusted-client store. The service does not
silently fall back to that local file if the platform authority fails, and no
automatic migration of existing trusted-client JSON files is provided.

Back up this database with the rest of the stopped platform state. It contains
private credential signing material as well as digests and must never be
served, logged or committed. A successful credential proof only identifies a
workspace: callers must still check current account and membership authority.

Core also exposes a durable PKCE authorization-code service. Codes are stored
only as digests, bound to the approving session, installation and exact
redirect, and consumed atomically before credential issuance. An uncertain
issuance result requires fresh consent; replay never mints another credential.
In service mode, `/connect/authorize` presents authenticated consent and
`/api/connect/authorize` checks the displayed request, same-origin evidence and
the person's tenant policy before issuing a code. Public token and revocation
requests require JSON and `fluxiq-client: browser-extension`; they do not use
cookie authority. The completion code stays in the URL fragment for the
extension to observe in its own tab and verify against its original state.
The extension-side initiation and observer still need integration; the typed
reference-code fallback is not implemented.

Issuance persists a tenant-bound credential and its custody holder before
returning it. Approval is sufficient: there is no second model-key unlock.
Only the exact validated approving session can delegate its own proven material;
normal use checks the authenticated client and current tenant authority. An account-wide queue enforces the connected-client limit within the
supported single Core process. Routed WebSockets resolve signed credential
bindings, recheck account and membership eligibility, and hold a tenant lease
until the socket closes. Managed hosts require a separate ticket authority
and are refused by this ordinary-client routing path.

Generic program HTTP routing and primary identity integration with tenant key
APIs are implemented. Dedicated tenant-sensitive routes, runtime isolation and
end-to-end extension acceptance remain launch prerequisites. These
features do not yet enable public customer execution. The deployment remains
one Core process, not an active-active cluster.

## Continuous Integration

`.github/workflows/deploy.yml` runs only when started by hand. Its image job
builds the image and runs `deploy/docker/smoke.sh` on both public profiles. Its
deploy job is switched off: no deployment target has been named, so it names
none, holds no credential, and runs only if the repository variable
`FLUXIQ_DEPLOY_ENABLED` is `true`, which is unset. `ci.yml` is unchanged.
