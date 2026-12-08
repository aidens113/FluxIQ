# Deploying The Cloud Platform To A Real Server

This runbook takes a FluxIQ deployment from one config file to a Linux server
you own, with `@fluxiq/cloud`'s `remote` driver: `fluxiq-cloud` runs on your
own machine, builds the images there, and runs Docker Compose on the server
over SSH. The design is in
[the cloud platform](../architecture/cloud-platform.md) ("The Remote
Driver"); rehearse every step first against the local rehearsal server
(`packages/cloud/rehearsal/remote-host/`), which this runbook's commands also
work against.

Start from `packages/cloud/examples/remote-production.config.json`. Every
value in it is a placeholder of the right shape.

## 1. The Server

- A Linux host with Docker Engine and the Compose plugin (`docker compose
  version` works), `tar`, and an SSH server. Two vCPUs and 4 GB of memory
  run Core, Caddy and a few dedicated browsers; each browser adds its
  `environments.limits.memory`.
- An account for the deployment (the config's `remote.user`, e.g. `fluxiq`)
  in the `docker` group, signing in by key only. Being in the `docker` group
  is root on that host in effect: use the account for this deployment and
  nothing else.
- A folder it owns for the bundle (`remote.dir`, e.g. `/srv/fluxiq`). Each
  `up` replaces `<remote.dir>/deploy/`.
- On your machine: Docker (images are built here), the OpenSSH client
  (`ssh`, `ssh-keygen`), Node 22 and a FluxIQ Core checkout at
  `source.root`.

### The Key And The Host Key

1. Make a key pair for this deployment only:
   `ssh-keygen -t ed25519 -N "" -C fluxiq-deploy -f /etc/fluxiq-cloud/ssh/id_ed25519`
   (any path; the config's `remote.identityFile`). Put the `.pub` line in the
   server account's `~/.ssh/authorized_keys`.
2. Get the server's host key from the server itself, not over the network
   you are about to trust: on its console run
   `cat /etc/ssh/ssh_host_ed25519_key.pub`. Write one line into the config's
   `remote.knownHostsFile`: `<host> ssh-ed25519 AAAA...` (with a port other
   than 22: `[<host>]:<port> ssh-ed25519 AAAA...`).
3. `fluxiq-cloud` checks the host key strictly against that file only and
   never adds to it. A changed host key stops every command until you put
   the new key there yourself.

## 2. DNS

Create these records before `up`; Let's Encrypt checks the site's name when
Caddy first asks for its certificate.

| Record | Name | Value | Why |
| --- | --- | --- | --- |
| A | `app.example.org` (the config's `domain`) | the server's IPv4 address | the panel and API |
| AAAA | `app.example.org` | the server's IPv6 address, only if it has one and port 80 and 443 answer on it | the same over IPv6; a wrong AAAA record fails Let's Encrypt's check |
| CAA | `example.org` (or `app.example.org`) | `0 issue "letsencrypt.org"` | only Let's Encrypt may issue for the name |
| TXT (SPF) | the mail domain of `email.from` (e.g. `mail.example.org`) | `v=spf1 include:<your relay's or Resend's SPF domain> -all` | receivers accept mail sent through your relay |
| TXT or CNAME (DKIM) | the selector your relay or Resend gives (e.g. `resend._domainkey.mail.example.org`) | the key they give | signed mail |
| TXT (DMARC) | `_dmarc.example.org` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@example.org` (start at `p=none` while you watch reports) | what receivers do with mail that fails SPF and DKIM |
| MX and TXT (return path) | the bounce subdomain your relay or Resend names (e.g. `send.mail.example.org`) | the MX host and SPF value they give | bounces come back to the sender, and SPF aligns |

Use a subdomain for mail (`mail.example.org`) so the deployment's mail
records never touch the organisation's own.

## 3. Ports

| Port | Direction | What |
| --- | --- | --- |
| 22 (or `remote.port`) | in, from your machine only | SSH for `fluxiq-cloud` |
| 80/tcp | in, from anywhere | Let's Encrypt's HTTP check and the redirect to HTTPS |
| 443/tcp and 443/udp | in, from anywhere | HTTPS, the client gateway's WebSocket and HTTP/3 |
| 587 or 465 | out | the SMTP relay (STARTTLS or TLS); none with Resend |
| 443 | out | Let's Encrypt, Stripe, Resend and image pulls |

Nothing else is published. Core's own listeners, the provisioning listener
(4780) and the cloud browser viewer (4779) are on the deployment's Docker
networks only; Caddy routes the viewer's socket
(`/api/platform/v1/environments/*/viewer/socket`) to it. Never publish 4000:
the config refuses it.

## 4. Mail

Exactly one of:

- An SMTP relay: `email.smtp` is `smtp+starttls://host:587` or
  `smtps://host:465` (plain `smtp://` is refused in production), with
  `username` and `passwordFile`.
- Resend: `email.resendApiKeyFile` names a file holding the API key; Core's
  Resend sender is used (`server.email.sender` is `resend` in the settings
  file the package writes). `email.from` must be
  on a domain verified in Resend.

Secret files (the relay password, the Resend key, the Stripe key and webhook
secret) live on your machine at the config's paths, readable by you only.
`up` reads them and sends their contents on ssh's standard input into the
deployment's secrets volume on the server: never an argument, an environment
variable, a file on the server or a log line.

## 5. Deploy

```sh
fluxiq-cloud render --profile production --config production.config.json --out ./bundle   # review
fluxiq-cloud up     --config production.config.json
fluxiq-cloud status --config production.config.json
```

Never run `fluxiq-cloud smoke` against production: it is the rehearsal's
end-to-end check, creates test accounts and ends with `down`.

`up` checks Docker here and on the server, generates the secrets that are
absent (kept in `secrets.dir`; back that folder up: the keyring seals the
data), builds the images, sends the bundle and the images, fills the secrets
volume, and starts Compose there. Caddy then gets its certificate from Let's
Encrypt. A second `up` changes nothing; after a Core upgrade, `up --build`
builds and sends the new image.

Core reads its server settings, the profile among them, only from the
settings file `up` renders into the secrets volume (`fluxiq_settings`):
`mode` decides the profile, and a config that also writes
`settings.server.profile` must write the same one. The image refuses to start
on any profile but `self-hosted` or `service`, so a deployment never runs as
`local`. Plain http on port 80 redirects to the same address on https, on the
https port the config names.

`down` removes the deployment from the server (everything labelled
`com.fluxiq.cloud.project=<project>`, the bundle) and, on your machine, the
images it built and sent. `--keep-data` keeps the volumes and secrets.

## 6. Rehearse First

```sh
pnpm --filter @fluxiq/cloud rehearsal:remote-host up --config examples/remote-rehearsal.config.json --project <name>
pnpm --filter @fluxiq/cloud cloud up    --config examples/.fluxiq/remote-host/<name>/fluxiq-cloud.config.json
pnpm --filter @fluxiq/cloud cloud smoke --config examples/.fluxiq/remote-host/<name>/fluxiq-cloud.config.json
pnpm --filter @fluxiq/cloud cloud down  --config examples/.fluxiq/remote-host/<name>/fluxiq-cloud.config.json
pnpm --filter @fluxiq/cloud rehearsal:remote-host down --config examples/remote-rehearsal.config.json --project <name>
```

The rehearsal server is a Docker-in-Docker container with sshd on this
machine. With `examples/remote-self-hosted-rehearsal.config.json`, Caddy's
certificate comes from Pebble, Let's Encrypt's test server, through the same
`acme_ca` path production uses (the service example uses Caddy's internal
authority on a `.localhost` name, because its smoke creates a dedicated browser
with the fake payment provider, which Core allows only on this machine); mail goes to Mailpit and
payments to stripe-mock or the fake provider. No DNS, mail or payment leaves
the machine.
