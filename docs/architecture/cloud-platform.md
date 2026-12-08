# Cloud Platform

`@fluxiq/cloud` (`packages/cloud`) builds and tears down the whole FluxIQ cloud
platform from one config file: Core on the `service` profile with its private
provisioning listener, Caddy in front with TLS, and on a rehearsal the
Mailpit mail sink, the stripe-mock payments API and the Pebble ACME
authority. It deploys to this machine's Docker (driver `local-docker`) or to
a Linux server over SSH (driver `remote`, below). Its command is
`fluxiq-cloud`:

```sh
fluxiq-cloud up      [--config <file>] [--build]
fluxiq-cloud status  [--config <file>] [--json]
fluxiq-cloud smoke   [--config <file>]
fluxiq-cloud down    [--config <file>] [--keep-data] [--keep-images]
fluxiq-cloud render  [--config <file>] [--profile local|production] --out <dir>
fluxiq-cloud schema
```

The config defaults to `./fluxiq-cloud.config.json`. Inside this repository,
run it without building with
`pnpm --filter @fluxiq/cloud cloud <command> --config <file>`.

## Three Modes

Every cloud unit is tested in all three ways FluxIQ runs:

| Mode | How | What it is |
| --- | --- | --- |
| Hosted service | `mode: "service"` (the default; `examples/local.config.json`, `production.config.json`) | The multi-user service: Core on the `service` profile, the provisioning listener, billing, sign-up (`signup`). |
| Self-hosted | `mode: "self-hosted"` (`examples/self-hosted.config.json`) | One company's own server: Core on the `self-hosted` profile (`deploy/compose/self-hosted.compose.yml`), Caddy with TLS, the full base product. No billing, payments, provisioning listener or sign-up: the config refuses those sections. A signed per-seat license (later) only adds company extras. |
| Local panel | `node scripts/run-fluxiq-web.mjs` from the repository root | The plain panel on this machine: none of the cloud modules, no billing calls. |

`fluxiq-cloud up`, `smoke` and `down` run the first two with their own
config; the smoke is per mode (see The Smoke). The third is started with the
script above and loads no commerce configuration (`FLUXIQ_COMMERCE_CONFIG_FILE`
is unset, so `getCommerceBilling()` is null and the webhook answers 404).

## One Deployment, Two Places

A local run is a rehearsal of the real server, not a different setup. Both
use the same image (built from `deploy/docker/Dockerfile`), the same Compose
file (`deploy/compose/service.compose.yml`), the same Caddyfile
(`deploy/caddy/Caddyfile.example`) and the same generated override. Only the
config's values differ:

| Setting | Local rehearsal (`examples/local.config.json`) | Real server (`examples/production.config.json`) |
| --- | --- | --- |
| `domain` | `app.fluxiq.localhost` (never reaches DNS) | the public host, e.g. `app.example.org` |
| `tls` | `internal`: Caddy's own local authority | `acme`: Let's Encrypt, with the operator's address |
| `email.smtp` | `smtp://mailpit:1025` (Mailpit, `sinks.mail`) | `smtp+starttls://host:587` or `smtps://host:465`, with `username` and `passwordFile` |
| `payments` | `http://stripe-mock:12111` (`sinks.payments`), a generated test key and webhook secret | `https://api.stripe.com`, `secretKeyFile` (test or live key) and `webhookSecretFile` (Stripe's signing secret) |
| `billing` | the plans and policy, `provider` `stripe` (or `fake`) | the same section; `fake` is refused |
| `signup` | `off` or `open`, rendered as `server.signup` in the settings file | the same |
| `source.root`, `stateDir`, `secrets.dir` | beside the config | the server's own paths (`/opt/...`, `/var/lib/...`, `/etc/...`) |
| `driver` | `local-docker`, or `remote` against the rehearsal host (`examples/remote-rehearsal.config.json`) | `local-docker` on the server itself, or `remote` from the operator's machine (`examples/remote-production.config.json`) |

The self-hosted remote rehearsal (`examples/remote-self-hosted-rehearsal.config.json`)
also rehearses the certificate: with `sinks.acme` the domain ends in `.test`
and `tls` is `acme`, and Caddy gets its certificate from Pebble, Let's
Encrypt's test server, exactly as production gets it from Let's Encrypt (The
Remote Driver, below). The service remote rehearsal
(`examples/remote-rehearsal.config.json`) creates a dedicated browser, which
its smoke does only with the `fake` payment provider, and Core refuses
`fake` on any origin but this machine's; so it uses `app.fluxiq.localhost`
and Caddy's internal authority, and Pebble is rehearsed by the self-hosted
one. Production mail goes through an
SMTP relay or Core's Resend sender (`email.resendApiKeyFile`); exactly one of
the two is configured.

`render` writes exactly the files a server runs, without deploying. A test
(`packages/cloud/src/plan/tests/write-bundle.test.ts`) renders both examples
and asserts the whole difference: the deploy/ copies and the override are
byte-identical; `compose.env` differs in `FLUXIQ_CLOUD_PROJECT`, `FLUXIQ_BUILD_CONTEXT` and
`FLUXIQ_PROVISIONING_NETWORK`, plus the sink images and Mailpit's port that
exist only with sinks on; `env/service.env` differs in the site address,
instance id and name, ACME address and TLS directive, plus the sign-up URL
production sets; `env/fluxiq.settings.json` holds Core's server settings
(Core's Settings, below) and differs in the origin, mail sender and From,
plus the SMTP sign-in production sets;
the sinks file exists only when a sink is on; `env/commerce.json` has the same
keys in both and differs only in the plans' values and in `apiBaseUrl`, which
is set for the stripe-mock sink and absent for Stripe's own API. Each of those
is checked against the config field it comes from.

The profiles keep each other honest. `local` refuses a public certificate
authority: it takes `tls internal` with a `.localhost` domain, or with
`sinks.acme` `tls acme` against Pebble with a `.test` domain, and never
Resend; `production` refuses sinks, `tls internal`, a
non-public domain, plain `smtp://` and a missing `secrets.dir`. Credentials
are refused over plain `smtp://`, and `payments.apiBase` must be `https://`
unless it is the stripe-mock sink. With `billing`, a server needs
`payments.webhookSecretFile` (the sink generates its own), the `fake` provider
is local only, plans need unique price ids and a region for every non-control
grant, and `billing.maxVerificationAgeMs`, if given, must exceed
`refreshAfterMs`. `fluxiq-cloud schema` prints the full JSON
Schema; `packages/cloud/fluxiq-cloud.schema.json` is the same, for editors.
Every problem in a config is reported at once, with its path.

### Core's Settings

Core reads its server settings only from its settings file, never from its
environment: the profile, public origin, proxy trust, setup code file, the
client gateway's bind address and allowed origins, sign-up, the provisioning
listener, mail and the `docker` environment driver (`server.*` in
`fluxiq.settings.schema.json`). The package renders them from the config's
own words into `env/fluxiq.settings.json` (`renderServerSettings`), merged
with the config's `settings` block, copies it into the secrets volume as
`fluxiq_settings`, and names it with `FLUXIQ_SETTINGS_FILE` in the env
file. The config may not set a value the package derives
(`checkSettingsRules`), with one exception: `settings.server.profile` may be
written, and must then be the profile the config's `mode` runs (`service` or
`self-hosted`); any other value is refused with its path. A setting may be
written nested or named with dots (`"server.profile"`), as Core reads both,
and the checks treat the two alike; the rendered file writes `server` and
`panel` nested, once. Every other setting in the block is carried as
written, the panel's `panel.preset` among them (it replaced the
`FLUXIQ_PANEL_PRESET` environment variable). The env file keeps only what
Core still reads from its environment (the instance's id and name, the
sign-up link, the commerce file) and Caddy's values. The gateway binds every
interface of Core's container so Caddy reaches it on the edge network; it is
never published.

The image fails closed without the package too: it ships its own settings
file naming `server.profile: "self-hosted"` (`deploy/docker/fluxiq.settings.json`,
named by `FLUXIQ_SETTINGS_FILE`), and its start command runs
`deploy/docker/require-profile.mjs` first, which refuses to start a server
whose settings file names any profile but `self-hosted` or `service` (an
unset profile is `local`). `deploy/compose/*.compose.yml` mount the
operator's settings file there (`deploy/env/*.settings.example.json`); the
package's override replaces it with the rendered one in the secrets volume.

### Prices Are Configuration

FluxIQ alone sets prices, in the config's `billing.plans`, never in code.
Each plan is one Stripe price with a `unit`: `dedicated-browser` (a dedicated
browser each), `seat` (a team seat each) or `flat` (the default: one price
for the whole plan); the Stripe item quantity is the count. The hosted offer
is a `browser` plan, a `seat` plan and a `flat` plan, as the examples show.
`unit` is rendered into `env/commerce.json` and read by
`apps/web/src/server/commerce/config.ts`; a `dedicated-browser` plan must
include a dedicated grant.

Quantities are counts. A plan's grants carry a `quantity`; Checkout sells
each line item with its quantity, and the subscription's grants keep it. Cloud
admission (`CloudAdmissionService`, still the one admission authority) counts
the dedicated browsers an account already holds and admits a new one only
while that count is below the grants' quantity: a `dedicated-browser` item
bought with quantity two admits two environments, and the third is refused
with `entitlement-exhausted`. A lapse refuses new environments and never stops a
running one. Changing a price, a plan or a quantity is a config change.

The paying account is resolved from FluxIQ's own records, never from the
provider's echo alone: starting a Checkout records the account, plan and
customer, and the webhook binds the subscription to the account through that
record. The subscription's `fluxiq_account_id` metadata is set and
cross-checked; metadata naming another account is refused
(`account-mismatch`), and a subscription no checkout binds is recorded as
nothing (`unbound`). Starting a new Checkout, or closing the account, expires
the account's open one. Buying (`iam:StartCheckout`) is open to a workspace's
administrators and owners; the plan page is `/plans`, which answers 404 while
the server bills nothing.

## What `up` Does

1. Checks Docker is running: here, and with the remote driver also on the
   server, over SSH (a host it cannot reach is named with its known_hosts
   file before anything is created).
2. Generates the secret files that are absent (the provisioning token, the
   setup code, the host keyring, and a key and a webhook signing secret for
   stripe-mock), readable by
   their owner only. Operator files (a real Stripe key, an SMTP password) are
   never generated: their absence stops `up` with their paths. A secret is
   never regenerated, so data sealed under the keyring stays readable.
3. Records which images are absent before it starts (Caddy, the sinks, the
   Dockerfile's base image when it builds), so `down` can remove exactly
   those.
4. Writes the bundle to `<state>/deploy/`: copies of the Compose file and the
   Caddyfile (with the viewer socket's block, below), `compose/cloud.override.yml`,
   the optional Compose fragments the config chooses (`COMPOSE_FRAGMENTS` in
   `packages/cloud/src/plan/compose-fragments.ts`: one line adds one),
   `compose/sinks.compose.yml` (only with a sink), `compose/compose.env`,
   `env/service.env`, `env/fluxiq.settings.json`, `env/commerce.json` (with `billing`), `acme/pebble-config.json`
   (with `sinks.acme`) and `deployment.json`. The remote driver then sends
   it to `<remote.dir>/deploy/` on the server as a tar archive on ssh's
   standard input, replacing an earlier copy.
5. Creates the `<project>_runners` network for the runner containers I5
   describes (traffic between containers disabled).
6. Builds `fluxiq-cloud/core:<package version>` on this machine when it is
   missing (or with `--build`). With `environments`, runs the config's
   `runner.prepare` commands in the extension checkout (its own build, such
   as `pnpm --filter <package> build`; on Windows through `cmd.exe`, which is
   why their words are plain characters only), then builds the runner image
   `fluxiq-cloud/runner:<package version>` from it (labelled, so `down`
   removes it), and finds the engine socket's group, which Core's container
   joins. With the remote driver both images are sent to the server with
   `docker save` and `docker load` (only when the server's image of that
   name has another id) and never built there.
7. Copies the secrets into the `<project>_secrets` volume (below), then
   `docker compose up --detach --wait --no-build`, on the server with the
   remote driver.
8. With `tls internal`, exports Caddy's local root certificate to
   `<state>/certs/root.crt` for clients to pin; with `sinks.acme`, waits
   until Caddy serves a certificate Pebble issued and exports Pebble's
   issuing root instead. With `environments`, also copies it into the
   secrets volume as `runner_authority`, which Core passes to each runner it
   creates.

Each step is recorded in `<state>/state.json` before the next, so a failed
`up` can be removed with `down`. A second `up` changes nothing.

### Secrets

Every secret reaches Core as a file under `/run/secrets/`, owned by Core's
user (uid 1000) and readable only by it, in a folder only root can write:
Core's private-file check on the host keyring requires exactly that. Here
`/run/secrets` is the `<project>_secrets` volume, mounted read-only; the
override clears the base file's Compose secrets (`!reset`). On every `up` a
throwaway container (Core's image, as root, no network, only the
`CHOWN` capability, read-only root) receives the secret files' contents on
standard input and writes each as `<name>`, mode 0400, owned by 1000:1000,
removing any no longer configured.

The two Compose mechanisms cannot do this, as checked on Docker Desktop
29.9.3 and Compose 5.7.0: file secrets are bind mounts outside Swarm, Compose
ignores `uid`, `gid` and `mode` for them, and Docker Desktop shows a Windows
file as `root:root` mode 0777, which Core refuses; variable-sourced secrets
are refused on a read-only service ("`file` is the sole supported option").
The volume works the same on Docker Desktop and on a Linux server, and the
operator never has to set ownership on the host files. A secret's value is
never in a config, env file, image, argument or container environment.

`deployment.json` lists the volume and each secret's file, for an operator
who runs Compose by hand.

### Dedicated Browsers

A service on the local profile, and a self-hosted server on either profile,
may add `environments` (examples: `examples/local-environments.config.json`,
whose billing provider is `fake`, and the two remote rehearsals):
`runner.context` names the extension checkout, `runner.prepare` the commands
that build it, `limits` each runner's memory, CPUs and processes. On a
service the config refuses it on the production profile (production gives
each environment its own virtual machine) and without a plan that grants a
dedicated browser. The override then mounts the engine's socket into Core (in
its group) and the settings file configures Core's `docker` driver
([dedicated browser environments](./dedicated-browser-environments.md)). The
gateway's allowed origins must include the runner's extension
(`chrome-extension://kknpahmjpoklhjbelapilpkhedbkheck`).

The security shape: giving Core the socket gives Core the engine, so whoever
controls Core's process controls every container on that host (root on the
host, in effect). Runners are created by Core alone, labelled for the project
and the environment, on the `<project>_runners` network with traffic between
containers off, and reach Core only through the public origin. That is
acceptable where the operator owns the host and Core is the only thing on it
(a rehearsal, or one company's own server); it is never the shape of the
multi-tenant production service. On a self-hosted server Core admits a
dedicated browser only through cloud admission, which it has today only with
billing; until Core admits self-hosted environments, the settings are in
place and Core creates none (see Limits).

The `fake` payment provider takes no money: Core refuses it on any origin
that is not this machine's, and the config on the production profile. A
Checkout of it is paid by the provider's own signed
`checkout.session.completed` naming `fake_sub_<checkoutId>`: the fake then
creates that plan's subscription (active for a month, the line's quantity),
decided by the plan configuration alone. Like a real provider it keeps its checkouts and
subscriptions across FluxIQ's restarts (`<FluxIQ root>/platform/commerce/fake-provider.json`,
beside the ledger): before t953's round 2 it held them in memory only, so an
account deleted after a restart failed closing its billing
(`subscription-missing-at-provider`, answered as a 500).

## What `down` Removes

Compose's own `down` first (a graceful stop), then every container, network,
volume and image carrying the label `com.fluxiq.cloud.project=<project>`,
then what the state file records: images pulled because they were absent
(one something else now uses is kept and reported), the trusted certificate,
the generated secrets, the exported certificate and the bundle. With the
remote driver the labels are swept on the server's engine, the server's copy
of the bundle is removed, and on this machine only the images `up` built and
sent (recorded, and still labelled) and the base images its builds pulled.
Nothing unlabelled and unrecorded is touched. `down` on nothing succeeds.

- `--keep-data` keeps the volumes, the secrets that seal them and the state:
  a restart that keeps every account.
- `--keep-images` keeps the built and pulled images, so the next `up` does
  not rebuild.

Docker's build cache is not removed (BuildKit cache entries carry no labels);
`docker builder prune` clears it.

## Local Trust

`tls.trustLocalCa` is off by default: clients pin the exported certificate
(the smoke does). Turned on, on Windows, `up` adds Caddy's local root to the
current user's Root store (`certutil -user -addstore`; Windows asks the person
to confirm) and records its thumbprint; `down` removes that one certificate.
The machine store is never touched.

## The Smoke

`fluxiq-cloud smoke` checks a local rehearsal end to end, from outside:

1. `/api/health` over TLS, pinned to the exported certificate; discovery
   names the `service` profile and the wss gateway on the public origin
   (Core read its settings file); plain http on the published http port
   answers one redirect to the same path on the public origin, its https
   port included.
2. The provisioning listener answers: two accounts created through it from a one-shot
   container on the provisioning network, as a sign-up site's backend does
   (the app's own sign-up page is later work).
3. Their welcome emails read from Mailpit's API; each sets its password
   through `/welcome/submit` over TLS.
4. Both sign in through `/api/auth/login`; each sees only itself in
   `/api/accounts/members`.
5. The payments API answers with the deployment's key, from the edge network.
6. The billing webhook, posted without cookie or Origin to
   `/api/platform/v1/commerce/webhook` over TLS, three ways: a test event
   signed with the generated secret that names no subscription is accepted
   and ignored; one that names stripe-mock's subscription makes billing fetch
   it, but no checkout FluxIQ recorded binds it to an account, so nothing is
   recorded and the delivery answers 200 `unbound`; the first body signed
   with another secret is refused with 400.
7. The checkout journey: the first account reads the plans and starts a
   Checkout of the plan that sells dedicated browsers (the panel answers the
   Checkout URL; the account reads `checkout-pending`); Stripe's signed
   `checkout.session.completed` binds the subscription to that account
   through FluxIQ's checkout record and writes a ledger version; the same
   delivery again is a duplicate, and a signed subscription update writes the
   next version; the second account, which bought nothing, reads no plan and
   no dedicated browser. stripe-mock's only subscription fixture is set to end
   in 2000, so the recorded subscription reads `ended` and grants nothing: the
   smoke proves account resolution and the ledger write, not a paid grant (see
   Limits).
8. `down --keep-data`, `up`, and both accounts sign in again, still isolated.
9. A final `down`; no labelled container, network, volume or image is left.

With `environments` and the `fake` provider, steps 6 and 7 are replaced by
the dedicated browser journey: the first account buys the browser plan (the
fake provider's signed completion), creates a browser over HTTPS (the answer
comes once its runner container runs and its client enrolled at that
workspace's gateway; the container is labelled for the project and the
environment, and `docker inspect` shows no ticket), a repeated create is the
same browser, the next one is refused (`entitlement-exhausted`), the second
account is refused (`subscription-required`), sees none and cannot stop it,
and deleting it removes its container and volume. After the restart, the
first account creates another browser and is deleted through the
provisioning listener; the purge removes that container and volume.
The deletion either finishes or, when a step must wait, is answered
`scheduled` and finished by the deletion sweep; it never answers 500. When
any provisioning call does fail unexpectedly, the listener's one log line
names the failure's kind (class and machine code, such as
`failure=Error:workspaces.close_failed`), never its message.

A self-hosted server's smoke is shorter: `/api/health` and `/api/ready` over
TLS; discovery names the `self-hosted` profile and the wss gateway; plain
http redirects to the public origin with its port; the commerce webhook
answers 404 (no billing); `down --keep-data`, `up`, and the
same checks again; a final `down` that leaves nothing labelled.

With the remote driver the smoke runs from this machine against the server:
HTTPS goes to `remote.host` with the deployment's name and the pinned root,
and Docker steps (the provisioning container, Mailpit's inbox, which listens
on the server's loopback only) run on the server's engine over SSH.

A failed check stops with what it observed and leaves the stack up for a
look; `fluxiq-cloud down` removes it.

## The Remote Driver

`driver: "remote"` with a `remote` section (`host`, `port`, `user`,
`identityFile`, `knownHostsFile`, `dir`) runs the same bundle on a Linux
server from the operator's machine, with the system `ssh`:

- Every Docker command is one ssh call. Its words are single-quoted for the
  server's shell, so none is reinterpreted, and the config refuses a host,
  account or folder with characters a shell or ssh could misread.
- ssh signs in with `identityFile` only (no agent), never prompts, and checks
  the server's key strictly against `knownHostsFile` only
  (`StrictHostKeyChecking=yes`, `UpdateHostKeys=no`): a server whose key is
  not in that file is refused, and nothing is ever added to it. No
  forwarding of any kind.
- Secrets travel on ssh's standard input into the labelled secrets volume:
  never an argument, a variable, a file on the server, a log line or the
  state file.
- Images are built here and sent with `docker save` and `docker load`; the
  server never builds.

`packages/cloud/rehearsal/remote-host/` is the rehearsal server: Docker
(Docker-in-Docker) and sshd in one labelled container on this machine, with
SSH, HTTP and HTTPS on free loopback ports. Its script makes the key pair and
the known_hosts entry in `<config dir>/.fluxiq/remote-host/<project>/` and
writes the config to deploy with:

```sh
pnpm --filter @fluxiq/cloud rehearsal:remote-host up --config examples/remote-rehearsal.config.json --project <name>
pnpm --filter @fluxiq/cloud cloud up --config examples/.fluxiq/remote-host/<name>/fluxiq-cloud.config.json
pnpm --filter @fluxiq/cloud cloud smoke --config ...   # then status, down
pnpm --filter @fluxiq/cloud rehearsal:remote-host down --config examples/remote-rehearsal.config.json --project <name>
```

The Pebble sink (`sinks.acme`, local profile only) runs on the edge network
and is never published. Caddy's global options name it (`acme_ca`,
`acme_ca_root`, inserted into the copied Caddyfile), and Caddy answers to
the site's name on the edge network, where Pebble checks the challenge.

## On A Real Server

`docs/operations/cloud-real-server.md` is the runbook: the server, DNS
records (A/AAAA, CAA, SPF, DKIM, DMARC, return path), ports, mail by SMTP
relay or Resend, and `fluxiq-cloud up` with the remote driver from the
operator's machine (or `local-docker` on the server itself).

The cloud drivers (`aws`, `gcp`, `azure`) are not built; a config naming
one is refused by every command except `render`.

### The Viewer Socket

Every Caddyfile a deployment writes carries the cloud browser viewer's
socket in its own block before the catch-all,
`handle /api/platform/v1/environments/*/viewer/socket`, proxying to Core's
viewer listener `fluxiq:4779`, which is on the deployment's network only and
never published. The block is inserted into the copy until
`deploy/caddy/Caddyfile.example` carries it itself.

## Limits

- The image is built from a Core checkout; a published image is later work.
- The extension origins in the examples are placeholders of the right shape.
- Billing configuration: the config's `billing` section is rendered as
  `env/commerce.json`, copied into the secrets volume as `commerce_config`, and
  named by `FLUXIQ_COMMERCE_CONFIG_FILE` (the one file Core's billing reads,
  `apps/web/src/server/commerce/config.ts`); its secret paths are the volume's
  `stripe_secret_key` and `stripe_webhook_secret`. Without `billing` nothing
  is rendered and the server bills nothing.
- A paid grant cannot be produced locally through stripe-mock: its only
  subscription fixture ended in 2000, so the stripe-mock checkout journey
  proves account resolution and the ledger write but not admission. The
  `fake`-provider config with `environments` proves a paid grant admitting a
  real dedicated browser end to end (above).
- Seats are carried as grant quantities and shown on `/plans`, but no seat
  limit is enforced on invitations yet; a plan combining dedicated browsers
  and seats works in Core's commerce file but the cloud config sells one price
  per plan. Both come with the billing-admin role.
- The count of dedicated browsers an account holds is kept and checked in the
  serving process. That is sound because one data root has exactly one
  serving process (t931's data-root owner file, `packages/fluxiq/src/server/data-root-owner`): a
  second process cannot serve the same root, so it cannot admit against a
  stale count. Serving one root from several processes would need an atomic
  count in the environment store.
- The image build sets `NODE_OPTIONS=--max-old-space-size=3584` for the
  `pnpm build` step only (`deploy/docker/Dockerfile`): `next build`'s type
  check needs more heap than Node's default inside a 4 GB build VM. Type
  checking stays on.
- Cloud admission (`getCloudAdmission()` in `apps/web/src/server/commerce`)
  is composed beside billing over the same ledger, with grace, trial and
  verification age from the same file (`maxVerificationAgeMs` defaults to
  twice `refreshAfterMs`). Its IAM target resolver is installed with
  `setCloudAuthorizer`; until one is, every admission is refused.
- Caddy's HTTP to HTTPS redirect and HSTS apply to the local name too. The
  redirect is the Caddyfile's own `http://` block, which names the published
  https port (`FLUXIQ_HTTPS_PORT`, which the compose files pass to Caddy), so
  a rehearsal on 28443 redirects there and not to 443; Caddy's automatic
  redirect would always name 443. With the default port the target carries an
  explicit `:443`, the same origin.
- Self-hosted dedicated browsers: Core's hosted environment controller exists
  only with cloud admission, which Core composes from billing
  (`apps/web/src/server/environments/hosted`). A self-hosted server has no
  billing, so its `environments` settings and runner image are in place but
  Core creates no dedicated browser there until it admits self-hosted
  environments (a Core change).
- Pebble makes a new issuing root each time it starts, so after a restart of
  the rehearsal's Pebble `up` exports the union of the roots it has seen.
