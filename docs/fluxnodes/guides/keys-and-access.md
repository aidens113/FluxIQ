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

1. **Make the pair.** Run `npx fluxiq init`. It creates `~/.fluxiq/keys/owner.pem` (private, readable by you only)
   and `~/.fluxiq/keys/owner.pub` (public), and a `[default]` profile in `~/.fluxiq/credentials`. Nothing is
   written into your project and nothing secret is printed. Running it again changes nothing that exists.
2. **Register the public half.** The panel's `POST /api/keys` takes one field, `publicKey`, as the base64url of
   the key's SPKI DER. It must be sent signed in to the panel, from the panel's own origin. To turn
   `owner.pub` into that text:

   ```ts
   import { createPublicKey } from "node:crypto";
   import { readFileSync } from "node:fs";
   import { homedir } from "node:os";
   import { join } from "node:path";

   const pem = readFileSync(join(homedir(), ".fluxiq", "keys", "owner.pub"), "utf8");
   const spki = createPublicKey(pem).export({ format: "der", type: "spki" });
   console.log(spki.toString("base64url"));
   ```

   Then, signed in to the panel, send it from the browser's developer console on the panel's own page:

   ```ts
   const publicKey = "<the text printed above>";
   const response = await fetch("/api/keys", {
     method: "POST",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({ publicKey })
   });
   console.log(response.status, await response.json()); // 201, with your key's id
   ```

   `GET /api/keys` lists your keys and `DELETE /api/keys` with `{ "keyId": "..." }` revokes one. A key is
   registered only by this call; presenting a new key in a proof never registers it. The panel has no screen for
   this yet.
3. **Use it.** `@fluxiq/sdk` proves the private key once at connect, through the key exchange
   (`POST /api/keys/session`), and sends the short session it gets back. The private key itself is never sent.

   ```ts
   import { FluxIQ } from "@fluxiq/sdk";

   // Self-hosted or hosted: name the server. The key is found in the key chain
   // (FLUXIQ_KEY, FLUXIQ_KEY_FILE, FLUXIQ_KEY_PROFILE, or the [default] profile).
   const fluxiq = await FluxIQ.connect({ url: "https://fluxiq.example.org" });

   // Or name the key outright.
   const named = await FluxIQ.connect({
     url: "https://fluxiq.example.org",
     credential: { kind: "api-key", key: process.env["MY_FLUXIQ_KEY"] ?? "" }
   });
   ```

Never put a private key in a web page. `@fluxiq/sdk/client` refuses one (`key_unreadable`).

### A paired-client token

A paired client is a program that holds a device or environment (the browser extension, a phone app, a kiosk) and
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

A page the panel serves is already signed in. It uses the panel's own cookie, so there is nothing to get:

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
  [quick start](../README.md#five-minute-quickstart).

Logins and keys a Flow uses on other sites are separate. They are under **Settings**, **Advanced**, **Saved logins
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
