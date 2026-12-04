# SDK: connecting to a server

`FluxIQ.connect` reaches every kind of FluxIQ server the same way: the local engine (`fluxiq dev`), a hosted
panel, a self-hosted server and a cloud server. FluxNodes are the only way into FluxIQ, so every client
(a script, the chat, a phone app, a desktop program) connects through this one call, or through the HTTP API
it wraps. It takes one shape, `FluxIQServerConnection`, from `@fluxiq/contracts/connection`. A small
complete example for each server and each credential is in
[connecting to servers](../examples/connecting-to-servers.md).

```ts
type FluxIQServerConnection = {
  url?: string;
  credential?: { kind: "api-key"; key: string } | { kind: "paired-client"; token: string } | { kind: "panel-session" };
};
```

## Two entries

| Import | For | What it adds |
| --- | --- | --- |
| `@fluxiq/sdk/client` | Programs that run outside Node, such as the panel, and any other JavaScript platform | Nothing beyond the connection. It imports nothing from `process`, `fs`, `os` or any `node:` module, reads no environment or file, and makes no request until the first call. |
| `@fluxiq/sdk` | Node 22 or later | Everything in `@fluxiq/sdk/client`, plus the Node conveniences: `FLUXIQ_KEY`, `FLUXIQ_KEY_FILE`, `FLUXIQ_KEY_PROFILE`, `FLUXIQ_ENDPOINT`, `fluxiq.config.json`, the profiles of `~/.fluxiq/credentials`, and signing keys proven by the key exchange. Its `FluxIQ` is a subclass of the client entry's. |

Both export `FluxIQ`, `defineFluxNode`, `pipeline`, `z`, the errors and the connection types.

## The address

`url` is the server's address. Only its origin (scheme, host and port) is used; a path or query is dropped.

- `https://` on any host: the hosted service, a self-hosted server, a cloud server.
- `http://` on this computer: `localhost`, `127.0.0.1` or `[::1]`.
- `http://` on another computer, only with `allowUnencryptedConnection: true` (below).
- No `url`: the local engine at `http://127.0.0.1:3000` (`DEFAULT_ENGINE_URL`).

Anything else (plain `http://` to another machine without that option, a user name or password in the address, a
`#fragment`) is refused with `SdkError` code `connection` and issue code `connection.url`, before any request.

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

See [connecting to servers](../examples/connecting-to-servers.md#a-plain-address-on-a-trusted-network).
Keep tokens and keys out of the address: a user name, password or `#fragment` in it is refused, and a
credential belongs in `credential`.

## Credentials

| `credential` | What each call carries | Notes |
| --- | --- | --- |
| none | `FluxIQ-Client: sdk` only | Open mode. Only a local engine accepts it, and the local engine refuses a call that a browser makes for another origin. |
| `{ kind: "api-key", key }` | `Authorization: Bearer <key>` | For a key that is sent as it is. |
| `{ kind: "api-key", key }` with a signing key | `Authorization: Bearer <session token>` | A signing key is a private key: PEM text, or `fxkey1.<base64url>`. `@fluxiq/sdk` proves it once at connect by the key exchange (`POST /api/keys/session`) and never sends it. `@fluxiq/sdk/client` refuses it with `SdkError` code `key_unreadable`: never put a private key in code people download. |
| `{ kind: "paired-client", token }` | `Authorization: Bearer <token>` | The token a paired client was given. One word of visible characters. |
| `{ kind: "panel-session" }` | No token; the call is sent with `credentials: "include"` | The panel's sign-in cookie goes by itself. Use it from code the panel serves, with `url` set to the panel's address. |

Every call also carries `FluxIQ-Client: sdk`. The server decides whether it accepts a credential; the SDK only
presents it. With `@fluxiq/sdk/client`, a refused token or session fails on the first call as a `FluxNodeApiError`.

## Examples

```ts
import { FluxIQ } from "@fluxiq/sdk/client";

// The local engine, open mode.
const local = await FluxIQ.connect();

// A hosted panel, from a paired client.
const hosted = await FluxIQ.connect({ url: "https://panel.example.com", credential: { kind: "paired-client", token: "pc_example_token" } });

// A cloud server's panel, from code it serves.
const panel = await FluxIQ.connect({ url: location.origin, credential: { kind: "panel-session" } });
```

```ts
import { FluxIQ } from "@fluxiq/sdk";

// Node: the credential chain finds the server and the key.
const fluxiq = await FluxIQ.connect();

// Node: a signing key named outright, proven by the key exchange.
const proven = await FluxIQ.connect({ url: "https://fluxiq.example.org", credential: { kind: "api-key", key: process.env.MY_FLUXIQ_KEY! } });
```

In Node, a `credential` is used as given and the chain is not walked. Giving `credential` together with `apiKey`,
`keyFile` or `profile` is refused. The address still comes from `url`, then `FLUXIQ_ENDPOINT`, then the profile's or
project's, then the local engine.

## The Node key chain

With no `credential`, `@fluxiq/sdk` looks for a key in this order. The first source that names a key wins. A key
that was named and cannot be used is an error, never a step down the chain.

1. An option: `apiKey` (the key itself), `keyFile` or `profile`.
2. `FLUXIQ_KEY`, then `FLUXIQ_KEY_FILE`.
3. `FLUXIQ_KEY_PROFILE`.
4. The `profile` named in the project's `fluxiq.config.json`, found from the working directory upward.
5. The `[default]` profile of `~/.fluxiq/credentials`, when that file has one.
6. Nothing: open mode, which only a local engine accepts.

The keys in this chain are signing keys (PEM text or `fxkey1.<base64url>`), proven once at connect and never sent.
A profile in `~/.fluxiq/credentials` names an `endpoint` and a `key_file` that lives under `~/.fluxiq/keys/`. A
project's `fluxiq.config.json` may name a `profile` and an `endpoint`. It never holds a key, and one found in it is
refused (`key_insecure`).

## Client settings

`settings: { recordings?: boolean; offlineEngine?: boolean }` holds this client's values for two switches.

- `recordings`: save each exploring or repairing attempt's recording with its Flow.
- `offlineEngine`: run the Flow offline against its recordings after it is drafted.

They go with every run the connection starts, as the request's `context.clientSettings`. A run's own
`context.clientSettings` wins field by field. A connection with no settings sends no `context` of its own. A pipeline
run takes no `context`, so the settings do not go with it. Settings that are not booleans are refused at connect.

## Calls

Every route of the [FluxNode HTTP API](http-api.md) has a method.

| Method | Route |
| --- | --- |
| `run(node, inputs, options)`, `stream(...)` | `POST runs`, then the run's events; answers the check, `onPersonNeeded` and transforms in your process. `options.context` is the run's `context` (home project, an existing Flow, task identity, thread, client session); the connection's settings go beside it as `clientSettings`. A resume keeps its first context and refuses a new one (`run_request.context_on_resume`). Aborting `options.signal` sends the run's stop and ends the follow within about a second (the run's `ended` event if it came in time, else an `aborted` error: read the run with `getRun`); `options.onUnreachable` is called on every wait while the server cannot be reached, with how long and when the next try is |
| `startRun(request)` | `POST runs`, answering at once with the run's state; follows nothing and answers nothing |
| `startFlowRun(flowId, home, { start?, inputs?, context?, ... })` | `POST runs` with `flow`: an existing Flow of project `home`, run as its FluxNode, answering at once as `startRun` does |
| `follow(runId, after?, signal?)`, `follow(runId, { after?, signal?, node?, onPersonNeeded?, transforms?, onEvent?, onUnreachable? })` | `GET runs/{runId}/events`, the server-sent events, reconnecting after the last id seen with a widening wait that no count ends. While the server cannot be reached, `onUnreachable({ unreachableMs, nextTryMs, failures, reason })` is called on every wait, so a program can decide to stop; aborting `signal` ends the wait. Given handlers, it answers before yielding each event it has one for (a `node`'s check, a person-only moment, a registered transform), as `run` does, so a run begun with `startRun` or elsewhere is followed and answered in one loop; an event with no handler here waits for whoever can answer it |
| `answer(runId, answer)` | `POST runs/{runId}/answers` |
| `stop(runId, reason?)` | `POST runs/{runId}/stop` |
| `control(runId, "take_over" \| "hand_back")` | `POST runs/{runId}/control` |
| `getRun(runId)` | `GET runs/{runId}` |
| `getRunEvidence(runId)` | `GET runs/{runId}/evidence`, what the run did: its attempt's trail, steps, runtime session and datasets with their rows |
| `listRuns(query)` | `GET runs` |
| `resume(node, resumeHandle, { addBudgetUsd, secretInputs })`, or `startRun({ resumeHandle, addBudgetUsd, secretInputs })` | `POST runs`, carrying a run on; `addBudgetUsd` raises its budget, and `secretInputs` gives its secret inputs again after a restart |
| `register(node)`, `registerPipeline(built)` | `POST specs` |
| `exportFlow(name, { specHash?, pin?, proposal?, home? })` | `POST fluxnodes/{name}/export`; `home` is the project id a FluxNode living in a home project exports from |
| `exportFlow({ flowId, home, start? })` | `POST flows/export`: an existing Flow of project `home` by its id, whether or not it is any FluxNode's yet, as the same document `importFlow` takes |
| `importFlow(flow, { name?, home?, replace? })` | `POST flows/import`, filing an export under a FluxNode name so its next run replays it; `home` is a project id |

`startRun`, `answer` and `control` check their bodies against the contracts first; a body the contracts refuse is an
`SdkError` with code `invalid_inputs`, and no request is sent. Every answer is checked against the contracts before your
program sees it, except `control`'s, whose body is the server's to shape; any 2xx answer is success.
