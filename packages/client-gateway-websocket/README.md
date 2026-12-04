# @fluxiq/client-gateway-websocket

The transport under [`@fluxiq/sdk`](https://github.com/aidens113/FluxIQ/blob/main/packages/sdk/README.md) and under
every environment client. FluxNodes are the only way into FluxIQ; this package carries the socket for a client that
holds what you automate (a phone, a desktop program, a website) and answers the engine when it asks what is there or
asks for an act.

Most programs never import it. You need it when you build a client for an environment:
`createEnvironmentClient` reports what the device shows and does what the engine asks, and
`createTestEnvironmentClient` runs the same environment with no device and no socket. The package also exports the
connection, host-lease, outbox, reconcile, session-pick and storage helpers those clients use, and re-exports the
protocol and recording types from `@fluxiq/contracts`. It has no Automation Studio client class: the old
`FluxIQAutomationStudioWebSocketClient` and its options type were removed, and `createEnvironmentClient` replaces them.

It runs on any JavaScript platform, browsers included, and depends only on `@fluxiq/contracts`. It does not install the FluxIQ Node runtime, SQLite, QR
generation, TypeDoc, or React.

## Run an environment client

An environment is defined once with `defineEnvironment`
(`@fluxiq/contracts/environment-nodes`) and registered on the engine with `registerEnvironment` (the `fluxiq`
package). The client holds the device:

```ts
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

const shop = defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop", // the name a FluxNode uses to say "run me here"
  attributes: {
    role: { weight: 10, showToModel: true },
    label: { weight: 60, showToModel: true }
  },
  identity: { idFrom: ["role", "label"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: {
    click: { description: "Click a link or a button.", params: z.object({ target: environmentNodeId() }) }
  },
  guidance: { instructions: "You are working a small online shop. Each line is one thing on the page." }
});

const client = createEnvironmentClient(shop, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  clientId: "shop-1", // this client's own id, the same every time, so it stays approved
  // What the page shows now. `ref` is your own pointer to each node.
  capture: () => ({
    settled: true,
    nodes: [{ ref: "b1", attributes: { role: "button", label: "Buy" }, actions: ["click"] }]
  }),
  // The engine names an action; `refs.target` is the ref you gave in `capture`.
  perform: async (action, refs) => {
    if (action === "click") console.log("clicked", refs.target);
    return {};
  },
  onPairing: (code) => console.log(`Approve this client in the panel. Code: ${code ?? "(none)"}`)
});

await client.start();
```

The model never sees a ref, an unshown attribute or a secret. A node can mark attributes `secret`: their values are
dropped from every screen, result and recorded act before anything is sent, and only the names go.

### Where the client may connect

`connection` is a `FluxIQServerConnection` (`@fluxiq/contracts/connection`): a `url` and a credential. With no
credential the client asks to be paired and a person approves it in the panel. Give it
`{ kind: "paired-client", token }` once you have a token. Only that kind and `panel-session` work today; the
`api-key` credential is refused.

- `wss://` or `https://` may name any machine.
- `ws://` or `http://` may name only this machine (`localhost`, `127.x.x.x` or `[::1]`), because the token crosses the
  network in clear.
- `allowUnencryptedConnection: true` lets `ws:` or `http:` name another machine. It is off by default, is never
  allowed with an API key, and sends the token in clear, so use it on trusted local networks only.
- Keep tokens out of the address.
- Every other scheme is refused.

## Test an environment with no device

`createTestEnvironmentClient` stands in for the client. You give it recorded screens and rules for how actions move
between them, then feed it the engine's messages.

```ts
import { createTestEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";

const shop = defineEnvironment({
  id: "shop",
  title: "Small shop",
  runtime: "shop",
  attributes: { role: { weight: 10, showToModel: true }, label: { weight: 60, showToModel: true } },
  identity: { idFrom: ["role", "label"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: { click: { description: "Click a link or a button.", params: z.object({ target: environmentNodeId() }) } },
  guidance: { instructions: "You are working a small online shop. Each line is one thing on the page." }
});

const buy = { ref: "b1", attributes: { role: "button", label: "Buy" }, actions: ["click"] };
const thanks = { ref: "t1", attributes: { role: "text", label: "Thank you" }, actions: [] };

const client = createTestEnvironmentClient(shop, {
  screens: { home: { settled: true, nodes: [buy] }, done: { settled: true, nodes: [thanks] } },
  on: [{ action: "click", target: "b1", from: "home", to: "done" }]
});

const sent: { type: string; payload: unknown }[] = [];
await client.attach({ send: async (type, payload) => { sent.push({ type, payload }); } });
await client.receive({ type: "server.execute_action", payload: { commandId: "c1", actionType: "shop.click", lasting: false, parameters: { target: "b1" } } });
console.log(client.screen()); // "done"
```

## What the connection does for you

- **Transport.** `FluxIQClientGatewayWebSocketClient` is one socket. It opens within an open deadline
  (`CLIENT_GATEWAY_OPEN_TIMEOUT_MS`, 10 s, unless `openTimeoutMs` says otherwise). A socket that never opens rejects
  with `FluxIQClientGatewayOpenError`, whose `code` is `open_timeout`, `open_failed` or `closed_before_open`.
- **Reconnecting connection.** `FluxIQClientGatewayConnection` keeps a client connected across sockets and reports
  `connecting`, `pairing`, `connected`, `reconnecting`, `error` or `disconnected`. It retries with a doubling delay
  (1,000 ms up to 30,000 ms by default), sends a heartbeat every 20,000 ms, and queues messages while the socket is
  down.
- **Offline outbox.** `ClientGatewayOutbox` holds queued messages under the client's trust lineage, project and
  recording. Each entry is stored on its own, so queueing a message costs the same however much is already queued.
  The queue is bounded by a byte budget, and by a count only if you pass one. Nothing is dropped silently: every drop
  is counted and reported to Core as a `client.outbox.entries_lost` marker.
- **Command reconciliation.** `ClientGatewayCommandReconciliation` makes sure a command is carried out at most once,
  across reconnects and restarts. A command that was in flight when the client stopped never reads as "did not
  happen", and a lasting act is never made twice. Whether an act lasts is what Core sent with the command. The host keeps its records in a `ClientGatewayStorageArea`
  (`clientGatewayMemoryArea` for the life of a process, or an area of its own that lasts longer).
- **Host-lease fencing.** `ClientGatewayHostLeaseLedger` refuses a command stamped with a stale or mismatched lease,
  as a failed, non-retryable result that did nothing.
- **Session pick.** `pickClientGatewaySession` and `clientGatewaySessionEligible` decide which ready client session a
  host may drive.

When a host supplies `tokenStorage`, the transport waits for its credential write to commit before it publishes
`server.session_ready` and acknowledges receipt. A failed read or write emits a fixed storage error, closes that
socket and stops automatic retries. This is a storage failure, not a lock. Socket callbacks are tied to the connection
that created them, so a late result from a replaced socket cannot publish readiness, run a command, or close its
replacement.

## License

Source-available under the FluxIQ license included with this package.
Commercial rights outside its community terms are available from
[license@getfluxiq.com](mailto:license@getfluxiq.com).
