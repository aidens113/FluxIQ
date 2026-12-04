# Connecting to servers

FluxNodes are the only way into FluxIQ, and `FluxIQ.connect` is how a program reaches them. It
works the same for every kind of server. Only the address and the credential change.

| Server | Address | Typical credential |
| --- | --- | --- |
| Local engine (`fluxiq dev`) | none, or `http://127.0.0.1:3000` | none, or your own key |
| Hosted panel | `https://` | `paired-client` token or `api-key` |
| Self-hosted server | `https://` | `paired-client` token or `api-key` |
| Cloud server | `https://` | `api-key`, or `panel-session` from code the panel serves |

There are two entries:

- `@fluxiq/sdk/client` is for programs that run outside Node. It reads no environment variable and no file.
- `@fluxiq/sdk` is for Node 22 or newer. It adds the key chain, profiles, signing keys and the
  `fluxiq` command line.

The addresses below use `example` names. Use your own server's address. The reference for every
option is [connecting the SDK](../reference/sdk-connect.md).

## The local engine

With no `url`, `FluxIQ.connect` reaches the local engine at `http://127.0.0.1:3000`. With no
credential it is in open mode, which only a local engine accepts. This example declares a FluxNode
and runs it. `runtime` names the environment the steps run in: it is the name that environment's definition gives in
[`defineEnvironment`](../guides/defining-an-environment.md). `android` is only the one chosen here.

```ts
import { FluxIQ, defineFluxNode, z } from "@fluxiq/sdk";

const openNotes = defineFluxNode({
  name: "notes.read-open",
  runtime: "android", // the environment to run in, by the name its definition gives in defineEnvironment
  goal: "List the notes that are not archived.",
  start: "com.example.notes",
  inputs: z.object({}),
  outputs: z.object({ notes: z.array(z.string()) }),
  scope: { apps: ["com.example.notes"], acts: [] }
});

const fluxiq = await FluxIQ.connect();
const run = await fluxiq.run(openNotes, {});
if (run.status === "achieved") console.log(run.outputs.notes);
```

The local engine refuses a call that a browser makes for another origin. Such a program uses a credential instead.

The examples that follow connect to other servers and list the most recent runs, which proves the
connection and the credential. Once connected, run a FluxNode exactly as above.

## A hosted panel, with a paired-client token

A paired client is a program a person approved in the panel. Pairing gives it a token. Keep the token
in an environment variable or a secrets store, never in the address and never in your repository.

```ts
import { FluxIQ } from "@fluxiq/sdk";

const token = process.env.FLUXIQ_PAIRED_TOKEN;
if (token === undefined) throw new Error("Set FLUXIQ_PAIRED_TOKEN.");

const fluxiq = await FluxIQ.connect({
  url: "https://panel.example.com",
  credential: { kind: "paired-client", token }
});
const { runs } = await fluxiq.listRuns({ limit: 5 });
console.log(runs.map((run) => `${run.name} ${run.state}`));
```

The same call works outside Node with `@fluxiq/sdk/client`. Only the import changes.

```ts
import { FluxIQ } from "@fluxiq/sdk/client";

export async function recentRuns(token: string): Promise<string[]> {
  const fluxiq = await FluxIQ.connect({
    url: "https://panel.example.com",
    credential: { kind: "paired-client", token }
  });
  const { runs } = await fluxiq.listRuns({ limit: 5 });
  return runs.map((run) => `${run.name} ${run.state}`);
}
```

## A self-hosted server, with a key

A signing key is a private key (PEM text, or `fxkey1.<base64url>`). The Node SDK proves it once when
it connects, by a key exchange, and never sends the key itself. Name it outright with an `api-key`
credential, or let the key chain find it (see [the key chain](#the-node-key-chain)).

```ts
import { FluxIQ } from "@fluxiq/sdk";

const key = process.env.FLUXIQ_KEY;
if (key === undefined) throw new Error("Set FLUXIQ_KEY.");

const fluxiq = await FluxIQ.connect({
  url: "https://fluxiq.internal.example.org",
  credential: { kind: "api-key", key }
});
const { runs } = await fluxiq.listRuns({ limit: 5 });
console.log(runs.map((run) => `${run.name} ${run.state}`));
```

A key that is sent as it is, a plain bearer key, works in both entries. Outside Node it is the only
`api-key` that works, because `@fluxiq/sdk/client` refuses a private key and never signs. Code that
people download should rarely hold any key. Prefer a paired-client token or the panel session there.

## A cloud server, from code its panel serves

Code the panel serves can use the person's sign-in. The `panel-session` credential carries no
token. The panel's cookie goes by itself, and the call is made with credentials included.

```ts
import { FluxIQ } from "@fluxiq/sdk/client";

export async function recentRunsFromThePanelPage(): Promise<string[]> {
  const fluxiq = await FluxIQ.connect({
    url: location.origin,
    credential: { kind: "panel-session" }
  });
  const { runs } = await fluxiq.listRuns({ limit: 5 });
  return runs.map((run) => `${run.name} ${run.state}`);
}
```

Use `panel-session` only from code the panel itself serves, with `url` set to the panel's address.

## Choosing recording and offline settings

A connection can carry two switches for every run it starts. Both are on by default. A person can also turn
them off in the panel, and a FluxNode can set them in its `options`. See
[replay and offline building](../guides/replay-and-offline-building.md).

```ts
import { FluxIQ } from "@fluxiq/sdk";

// Both switches are true unless something turns them off. Setting one false turns it off for this connection.
const fluxiq = await FluxIQ.connect({ settings: { recordings: true, offlineEngine: true } });
console.log(await fluxiq.listRuns({ limit: 1 }));
```

## The Node key chain

When you give no `credential`, `@fluxiq/sdk` looks for a key in this order and uses the first it finds:

1. an option: `apiKey`, `keyFile` or `profile`;
2. the `FLUXIQ_KEY` environment variable, then `FLUXIQ_KEY_FILE`;
3. `FLUXIQ_KEY_PROFILE`;
4. the `profile` named in the project's `fluxiq.config.json`;
5. the `[default]` profile in `~/.fluxiq/credentials`;
6. nothing, which is open mode.

A key that was named and cannot be read is an error. The chain never steps down past it. A profile points at
a key file that must live under `~/.fluxiq/keys/`. The server comes from `url`, then `FLUXIQ_ENDPOINT`, then the
profile's or project's `endpoint`, then the local engine.

```ts
import { FluxIQ } from "@fluxiq/sdk";

// Uses the "work" profile of ~/.fluxiq/credentials: its endpoint and its key file.
const fluxiq = await FluxIQ.connect({ profile: "work" });
console.log(await fluxiq.listRuns({ limit: 1 }));
```

`fluxiq.config.json` names a profile and an endpoint. It never holds a key, and the SDK refuses one that does.

```json
{ "profile": "work", "endpoint": "https://fluxiq.internal.example.org" }
```

## What is refused, and why

Every refusal below happens before any request is sent, as an `SdkError` with code `connection` unless
noted. See [errors](../reference/errors.md#connection-issue-codes).

| You wrote | Why it is refused |
| --- | --- |
| `url: "http://fluxiq.example.org"` | A plain `http://` address to another machine would send your credential across the network in clear. Use `https://`. Plain `http://` is allowed on this computer (`localhost`, `127.0.0.1` or `[::1]`), and on another machine only with [`allowUnencryptedConnection`](#a-plain-address-on-a-trusted-network). |
| `allowUnencryptedConnection: true` together with `credential: { kind: "api-key", ... }` (or an API key from the Node chain) | The key would cross the network in clear, so it is never allowed. Use a `paired-client` token. |
| `url: "https://user:secret@fluxiq.example.org"` or a `#fragment` | A user name, password or fragment in the address is refused. Put the credential in `credential`. |
| A token in a start address, such as `start: "https://app.example/?token=..."` | Not a connection error, but never do it. A start address is stored with the FluxNode's spec and its learned Flow, so a token in it would be saved. Pass a secret as a secret input instead (see [the spec](../reference/spec.md#secret-inputs)). |
| `credential: { kind: "api-key", key: "-----BEGIN PRIVATE KEY-----..." }` from `@fluxiq/sdk/client` | This entry never signs, and a private key must never be put in code people download (`key_unreadable`). Use `@fluxiq/sdk` in Node, or a paired-client token. |
| `credential` together with `apiKey`, `keyFile` or `profile` | Two ways to name the key. Give one. |
| `apiKey`, `keyFile`, `profile`, `env` or `cwd` from `@fluxiq/sdk/client` | Those are Node conveniences. Pass `credential` instead. |
| A key in `fluxiq.config.json` | A project never holds a key (`key_insecure`). Name a profile instead. |
| Settings that are not `true` or `false` | `recordings` and `offlineEngine` take booleans. |

## A plain address on a trusted network

`allowUnencryptedConnection` (optional, default `false`) lets `url` be a plain `http://` address on another
computer, for a network you trust. Whatever credential you give then crosses that network unencrypted. It is never
allowed together with an API key: the connect call fails with a clear error. `https://` addresses and `http://`
addresses on this computer never need it.

```ts
import { FluxIQ } from "@fluxiq/sdk";

const token = process.env.FLUXIQ_PAIRED_TOKEN;
if (token === undefined) throw new Error("Set FLUXIQ_PAIRED_TOKEN.");

const fluxiq = await FluxIQ.connect({
  url: "http://192.168.1.10:3000",
  credential: { kind: "paired-client", token },
  allowUnencryptedConnection: true
});
```

It works the same in `@fluxiq/sdk/client`. The address is still judged as an `https://` one in every other way, so a
user name, password or fragment in it is refused.

## The environment client and plain addresses

`@fluxiq/sdk` runs FluxNodes. A different program, an **environment client**, attaches an
environment (a device, an app, a website) to a server so a FluxNode has something to act on. It comes
from `@fluxiq/client-gateway-websocket` and is made with `createEnvironmentClient`. It takes the
same connection shape as the SDK, as `connection`.

```ts
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

const notes = defineEnvironment({
  id: "notes",
  title: "Notes app",
  runtime: "android",
  attributes: { label: { weight: 60, showToModel: true } },
  identity: { idFrom: ["label"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: { tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) } },
  guidance: { instructions: "Each line is one thing on the screen. Tap controls to move around." }
});

const token = process.env.FLUXIQ_PAIRED_TOKEN;
if (token === undefined) throw new Error("Set FLUXIQ_PAIRED_TOKEN.");

const client = createEnvironmentClient(notes, {
  connection: { url: "wss://fluxiq.internal.example.org/client", credential: { kind: "paired-client", token } },
  clientId: "notes-phone-1", // the id this client was approved with
  capture: () => ({ settled: true, nodes: [] }),
  perform: () => ({})
});
await client.start();
```

Its rules for the address are:

- `wss://` (or `https://`) may name any machine.
- `ws://` (or `http://`) may name only this machine: `localhost`, an address in `127.0.0.0/8`, or `[::1]`.
- Any other scheme is refused.

For a trusted local network that has no TLS, such as a device on your own bench, this client alone has one
extra option, `allowUnencryptedConnection: true`. It lets a plain `ws://` or `http://` address name another
machine. Know its limits before you use it:

- It is **off by default**.
- It sends the token in clear across the network. Use it only on a network you trust.
- It is **never allowed with an API key**. The client refuses (`environment_client.insecure_url`).
- Today the environment client refuses an `api-key` credential in any case
  (`environment_client.credential_unsupported`). Use a `paired-client` token.
- `FluxIQ.connect` has the same option, with the same limits; see
  [a plain address on a trusted network](#a-plain-address-on-a-trusted-network).

```ts
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

const bench = defineEnvironment({
  id: "bench",
  title: "Bench device",
  runtime: "bench",
  attributes: { label: { weight: 60, showToModel: true } },
  identity: { idFrom: ["label"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: { press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) } },
  guidance: { instructions: "Each line is one thing on the device's screen. Press buttons to move around." }
});

const token = process.env.FLUXIQ_PAIRED_TOKEN;
if (token === undefined) throw new Error("Set FLUXIQ_PAIRED_TOKEN.");

// A trusted bench network with no TLS. The token crosses it in clear.
const client = createEnvironmentClient(bench, {
  connection: { url: "ws://192.168.1.20:4777/client", credential: { kind: "paired-client", token } },
  clientId: "bench-1", // the id this client was approved with
  allowUnencryptedConnection: true,
  capture: () => ({ settled: true, nodes: [] }),
  perform: () => ({})
});
await client.start();
```

For a device with no real hardware, `createTestEnvironmentClient` from the same package runs an environment
with no device at all, which is how an environment definition is tested. See
[an Android environment](android-environment.md) for a full environment, and how to register it with
`registerEnvironment`.

## Where next

- [Connecting the SDK](../reference/sdk-connect.md): every option and every call.
- [Authenticating](../guides/authenticating.md): what each credential may reach.
- [Replay and offline building](../guides/replay-and-offline-building.md): why the second run costs nothing.
