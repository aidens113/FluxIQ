# Keys and access

Two different kinds of key are in play, and they do different jobs.

- A **FluxIQ credential** proves to a FluxIQ server who your program is. A server decides what it may do.
- A **model provider key** (Anthropic Claude or DeepSeek) pays for the model calls an exploring run makes. It
  lives in the panel, never in your program.

This page covers how you get each, for the three places a server can live, and what each credential may do.
The mechanics of every credential on the wire are in [authenticating](authenticating.md) and
[connecting the SDK](../reference/sdk-connect.md).

## Where you are connecting

| Server | Address | How you sign in to its panel |
| --- | --- | --- |
| Local | `http://127.0.0.1:3000` (`fluxiq dev` is the engine, the panel is a separate app) | The panel's `local` profile. First start keeps the loopback `admin` account; the panel finishes first setup on this computer. |
| Self-hosted | `https://<your host>` | The owner is claimed once with a setup code at `https://<your host>/setup`. See [self-hosting](../../operations/self-hosting.md#claim-the-owner). |
| Hosted workspace | `https://<the service's address>` | The account you made when you signed up. |

Anything that is not this computer must be `https://`, unless you pass `allowUnencryptedConnection: true` for a network
you trust (never with an API key; see [connecting to servers](../examples/connecting-to-servers.md#a-plain-address-on-a-trusted-network)).

## The three credentials, and how you get each

### Open mode (local engine only)

`fluxiq dev` accepts a call with no credential when it comes from this computer. Nothing to get:

```ts
import { FluxIQ } from "@fluxiq/sdk";

const fluxiq = await FluxIQ.connect();
```

It acts as the local owner, who sees every run. Only a local engine accepts it.

### An API key

An API key is an Ed25519 key pair. The private half stays with you. The server keeps only the public half,
registered against your person and workspace.

You manage your keys in the panel: **Settings**, **API keys** (`/settings#api-keys`). The screen lists your keys
in this workspace by their id (`fxk_...`), with when each was added, when a program last used it, and whether it
still works. It never shows a key's private half, and the list never carries one: the server does not have it.

There are two ways to get a key. Either way, the key acts as you.

**Make one in the panel.** Press **Make a key**. The panel makes the pair on your own computer, sends only the public half to the
server, and shows the private half once, as one line that starts `fxkey1.`, with a **Copy** button. Copy it then.
FluxIQ cannot show it again, because it never had it. If you lose it, revoke the key and make a new one. Press
**I have saved it** and the screen forgets it. Keep it where your program reads secrets, such as `FLUXIQ_KEY`,
never in code people download or in your repository. Where the panel cannot make Ed25519 keys, it says so and opens the
second way.

**Make one on your computer and add its public half.**

1. Run `npx fluxiq init` ([if it answers `Unknown command`](../README.md#the-command-line)). It creates `~/.fluxiq/keys/owner.pem` (private, readable by you only) and
   `~/.fluxiq/keys/owner.pub` (public), and a `[default]` profile in `~/.fluxiq/credentials`. It prints the key's
   id. Nothing is written into your project and nothing secret is printed. Running it again changes nothing that
   exists.
2. In the panel, press **Add a key you made**, paste the whole of `owner.pub`, and press **Add key**. The screen
   refuses private key text before sending anything, so pasting the wrong file sends nothing.

**Revoke a key** with its **Revoke** button. The screen asks once. A revoked key stops working at once, the
sessions it opened end, and it stays in the list marked revoked. You cannot undo a revoke.

You see and revoke only your own keys in this workspace. Whether you may list, add or revoke keys at all is
decided by your role (`iam:ListApiKeys`, `iam:EnrollApiKey` and `iam:RevokeApiKey`); if your role does not allow
it, the screen says so. Keys have no name and no narrower scope of their own: each acts as you, with your role.

The screen works through `GET`, `POST` and `DELETE` on `/api/keys`, signed in to the panel, from the panel's own
origin. A key is registered only that way; presenting a new key in a proof never registers it.

**Use it.** `@fluxiq/sdk` proves the private key once at connect, through the key exchange
(`POST /api/keys/session`), and sends the short session it gets back. The private key itself is never sent.

```ts
import { FluxIQ } from "@fluxiq/sdk";

// Self-hosted or hosted: name the server. The key is found in the key chain
// (FLUXIQ_KEY, FLUXIQ_KEY_FILE, FLUXIQ_KEY_PROFILE, or the [default] profile).
const fluxiq = await FluxIQ.connect({ url: "https://fluxiq.example.org" });

// Or name the key outright: the fxkey1. line from the panel, or PEM text.
const named = await FluxIQ.connect({
  url: "https://fluxiq.example.org",
  credential: { kind: "api-key", key: process.env["MY_FLUXIQ_KEY"] ?? "" }
});
```

Never put a private key in code people download. `@fluxiq/sdk/client` refuses one (`key_unreadable`).

### A paired-client token

A paired client is a program that holds a device or environment (a phone, a desktop program, a website) and
that a person approved in the panel.

1. The client connects to the server's gateway with no credential. The server answers that pairing is needed and
   gives a reference code, which `onPairing` receives.
2. A person opens the panel, **Security**, **Devices and apps**, finds the request under **Waiting for your
   approval**, and approves it when the code matches the one the client shows.
3. The client is given a token. It keeps it in the `tokenStorage` you pass `createEnvironmentClient` (memory only
   when you pass none), and connects with it from then on.

```ts
import { FluxIQ } from "@fluxiq/sdk";

const token = process.env["FLUXIQ_PAIRED_TOKEN"];
if (token === undefined) throw new Error("Set FLUXIQ_PAIRED_TOKEN.");

const fluxiq = await FluxIQ.connect({
  url: "https://fluxiq.example.org",
  credential: { kind: "paired-client", token }
});
```

A person can forget a paired client in the same screen, which revokes it. A pairing also stops working when the
person who approved it is disabled or removed.

### The panel session

Code the panel serves is already signed in. It uses the panel's own cookie, so there is nothing to get:

```ts
import { FluxIQ } from "@fluxiq/sdk/client";

const fluxiq = await FluxIQ.connect({ url: location.origin, credential: { kind: "panel-session" } });
```

A call made with the cookie must come from the panel's own origin.

## Model provider keys

Add the key in the panel: **Settings**, **AI keys** (`/settings#ai-keys`). Choose Anthropic (Claude) or
DeepSeek, and paste the key. FluxIQ keeps it sealed and never shows it again.

- The engine reads no model key from an environment variable or a file, and no SDK option takes one.
- A connected client uses the workspace's configured key straight away. There is no unlock step.
- With no enabled key, a run that needs a model does not fail. It ends `waiting_for_person` with
  `waitingReason: "setup"`, and carries on when you add the key. A run that only replays a saved Flow needs no key.
- For the local engine, the key goes into the data directory the engine serves. See the
  [quick start](../README.md#quick-start).

Logins and keys a Flow uses for other services are separate. They are under **Settings**, **Advanced**, **Saved logins
and keys for Flows**.

## What each credential may do

Every credential acts as a person, and the server decides each call from that person's permissions, the same way
for all three. The credential only narrows them.

| Credential | Acts as | What it may do |
| --- | --- | --- |
| Open mode | The local owner | Everything, on a local engine, from this computer only. Sees every run. |
| API key | The key's person, with their own role | Whatever that person may do. Valid only while the key is registered and not revoked, and the person still belongs to the workspace. |
| Paired client | The person who approved it | The person's permissions narrowed to `programs.read`, `programs.write`, `runtime.control` and `flows.write`. It cannot manage people, sign-in or the workspace's other keys. |
| Panel session | The signed-in person | Whatever that person may do. |

For FluxNode runs, the permissions behind each endpoint are in the table in [authenticating](authenticating.md#permissions).
In short: starting, answering, stopping and taking over a run need `runtime.control`; listing, reading and following
runs need `programs.read`; registering a spec and exporting or importing a Flow need `flows.write`.

Three limits hold for every credential:

- A person sees and controls only the runs they started. Another person's run answers `unknown_run`.
- A run is paid by the model key of the person who started it, through the credential it started with. An API key's
  run pays only while its key session lasts (an hour by default).
- Tenant isolation, revoking a client or key, and permission denial always apply. A setting never grants a
  permission.
