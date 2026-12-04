# Client Gateway WebSocket Integration

The client gateway is the WebSocket transport between a FluxIQ server and the
programs that host an environment: an Android driver, a desktop agent, a
program that drives a website. It is the transport, not the way into FluxIQ. FluxNodes
are the only way to use FluxIQ, and a client reaches them through `@fluxiq/sdk`.
A program that hosts an environment uses `createEnvironmentClient` from
`@fluxiq/client-gateway-websocket`, which speaks this protocol for it. No client
writes these messages by hand. This page documents the wire format for people
building or debugging the transport itself.

Pairing is global to the signed-in panel. A person approves a new client there,
and keys, settings and projects are managed in the panel, never in the client.

The gateway is also projected into the runtime kernel as a websocket transport.
Paired sessions appear as runtime clients with the capabilities they advertised
in `client.hello`, and runtime `execute_action` commands are delivered as
`server.execute_action` messages. The gateway still owns pairing and trust; the
runtime kernel owns dispatch selection, command attempts, run status, and
runtime traces.

## Development Endpoint

The local engine starts with the panel (from a checkout of the repository):

```bash
pnpm --filter @fluxiq/web dev
```

The default endpoint an environment client connects to is:

```text
ws://127.0.0.1:4777/client
```

The endpoint can be configured with:

```bash
FLUXIQ_CLIENT_GATEWAY_ENABLED=true
FLUXIQ_CLIENT_GATEWAY_HOST=127.0.0.1
FLUXIQ_CLIENT_GATEWAY_PORT=4777
FLUXIQ_CLIENT_GATEWAY_PATH=/client
FLUXIQ_CLIENT_GATEWAY_TRUST_TTL_MS=2592000000
FLUXIQ_PUBLIC_CLIENT_WS_URL=ws://127.0.0.1:4777/client
FLUXIQ_CLIENT_GATEWAY_ALLOWED_ORIGINS=chrome-extension://your-extension-id,moz-extension://your-extension-id
```

With none of the hosted settings below, a `local` install on loopback behaves
as it always has: no Origin allowlist is needed, no hello deadline or rate
limit applies, and the address the socket came from is its peer's.

## Hosted Transport Settings

The transport (`apps/web/src/server/client-gateway-websocket.ts`, its helpers
under `apps/web/src/server/client-gateway-websocket/`) reads these through
`resolveFluxIQDeploymentSettings` (`fluxiq/platform/profile`), which the web
runtime passes to `startClientGatewayWebSocketServer` as `profile`,
`allowedOrigins`, `publicUrl`, `trustProxy` and `limits`:

```bash
FLUXIQ_PROFILE=service                      # local (default) | self-hosted | service
FLUXIQ_PUBLIC_CLIENT_WS_URL=wss://app.example.com/client
FLUXIQ_CLIENT_GATEWAY_ALLOWED_ORIGINS=chrome-extension://<id>,moz-extension://*
FLUXIQ_TRUST_PROXY=true                     # only behind a proxy you run
FLUXIQ_CLIENT_GATEWAY_MAX_FRAME_BYTES=16777216
FLUXIQ_CLIENT_GATEWAY_HELLO_DEADLINE_MS=10000
FLUXIQ_CLIENT_GATEWAY_MESSAGES_PER_SECOND=50
FLUXIQ_CLIENT_GATEWAY_MESSAGE_BURST=200
FLUXIQ_CLIENT_GATEWAY_PENDING_PAIRINGS_PER_ADDRESS=5
FLUXIQ_CLIENT_GATEWAY_PENDING_PAIRINGS_TOTAL=1000
FLUXIQ_DRAIN_SECONDS=30
```

The values shown are the `self-hosted` and `service` defaults. The `local`
defaults are a 256 MiB frame cap, no hello deadline, no rate limit, no
per-address pairing cap and 1,000 pending pairings in all. An empty value keeps
the profile's default, and the hello deadline, rate, burst and per-address
pairing cap turn off with `0` or `off`.

### Origin allowlist

Each upgrade's `Origin` is judged by the platform contract's grammar
(`packages/contracts/src/platform/origin/`), not by string equality. An entry
is one of:

- an exact web origin in canonical form, such as `https://app.example.com` or
  `http://127.0.0.1:3000`;
- `chrome-extension://<32 letters a-p>` (Chrome and Edge ids differ, so list
  each);
- `moz-extension://<uuid>`, or `moz-extension://*` for every Firefox install,
  since Firefox gives each install its own id.

`*`, `null`, any other wildcard, a path, query or trailing slash, and any other
scheme are refused. The gateway is **public** under the `service` profile, or
under any profile bound beyond loopback. A public gateway refuses to start with
no rule, or with any refused entry; a non-public one warns about a refused
entry and drops it, and with no rule at all admits every Origin.

A missing or empty `Origin` (native clients send none) is admitted on a
non-public gateway and refused on a public one, allowlist or not. An Origin
that no rule admits gets `403 Forbidden`, audited as
`transport.origin_refused` with `reason` `missing_origin` or
`origin_not_allowed`.

### Limits

- **Frame size.** A frame whose declared payload length exceeds
  `maxFrameBytes` is refused from its header, before the payload is buffered;
  so is a fragmented message, or a pending buffer, that grows beyond it. The
  socket is closed with 1009 and destroyed (`transport.frame_too_large`).
- **Hello deadline.** Until a complete text message with
  `type: "client.hello"` arrives, the socket is closed with 1008 once
  `helloDeadlineMs` passes (`transport.hello_deadline`).
- **Rate.** Each socket has a token bucket of `messageBurst` messages refilled
  at `messagesPerSecond`; every complete data message and every ping or pong
  takes one. Over it, the socket is closed with 1008
  (`transport.rate_limited`). A burst left unset is one second's worth.
- **Pending pairings.** At start the transport calls
  `ClientGatewayService.setPairingLimits({ perAddress, total })` from
  `pendingPairingsPerAddress` and `pendingPairingsTotal`.

Every refusal is a security event (`ClientGatewayService.recordTransportEvent`),
so `onSecurityEvent` listeners see it as well as the audit ring.

### Client address

The address a connection counts as is the socket's peer, or, with
`FLUXIQ_TRUST_PROXY=true`, the rightmost `X-Forwarded-For` entry: the one the
trusted proxy appended, so a client cannot choose it by sending its own header.
Set it only when every connection arrives through a proxy you run, such as
Caddy terminating TLS for `wss://`. The full address goes only to the
gateway's own session record, for the per-address pairing cap; the audit,
events and snapshot carry its network prefix (`clientAddressPrefix`: IPv4
`/24`, IPv6 `/48`).

### Drain

The server handle has `beginDrain({ retryAfterMs, reason })`, `reason` being
`restart` (the default) or `shutdown`. From then on a new upgrade gets
`503 Service Unavailable` with `Retry-After` in whole seconds, and every open
socket is sent `server.going_away` once:

```json
{
  "type": "server.going_away",
  "payload": { "reason": "restart", "retryAfterMs": 30000 }
}
```

The client keeps its credential and reconnects after `retryAfterMs`; open
sockets are left for their clients to close. `openConnectionCount()` says how
many are still open, so a shutdown can wait up to `FLUXIQ_DRAIN_SECONDS` for it
to reach zero before closing the listener. The health response
(`GET /`) reports `draining`.

## Approval Flow

Pairing is an approval flow, not a code-entry flow.

1. User signs into the FluxIQ web panel.
2. Client opens the WebSocket connection.
3. Client sends `client.hello`.
4. FluxIQ replies with `server.pairing_required` and a `referenceCode`. While
   the client waits, a lapsed code is renewed on the same socket with another
   `server.pairing_required` (see [Pairing Required](#pairing-required)).
5. Client displays that reference code to the user.
6. The web panel shows a global modal with the same reference code. Closing it
   leaves the request in a "Review" bar until it is answered.
7. User clicks **Confirm** or **Decline** in the web panel.
8. If approved, FluxIQ sends `server.session_ready` to the waiting socket.
9. Client replaces its saved token with the returned token and includes it in
   the next `client.hello` message.

Approval creates a trusted-client identity bound to the approving operator and
the stable `clientId`; it does not make the current socket durable. FluxIQ
persists only a SHA-256 digest of the 256-bit credential. The raw token is sent
only to the client.

The user should only compare the reference code. They do not type it into the
client.

## Client Hello

```json
{
  "id": "message-1",
  "type": "client.hello",
  "protocolVersion": "0.1",
  "timestamp": 1785560378159,
  "payload": {
    "clientId": "extension-abc",
    "clientType": "extension",
    "name": "FluxIQ Extension Client",
    "version": "0.1.0",
    "capabilities": [
      {
        "id": "sample.actions",
        "label": "Sample actions",
        "kind": "action",
        "actionTypes": ["sample.action", "sample.capture"]
      }
    ]
  }
}
```

For reconnects, include the saved token:

```json
{
  "id": "message-2",
  "type": "client.hello",
  "protocolVersion": "0.1",
  "timestamp": 1785560379000,
  "payload": {
    "clientId": "extension-abc",
    "clientType": "extension",
    "name": "FluxIQ Extension Client",
    "token": "saved-session-token"
  }
}
```

## Pairing Required

If the client is not already trusted, FluxIQ responds:

```json
{
  "id": "server-message-1",
  "type": "server.pairing_required",
  "protocolVersion": "0.1",
  "timestamp": 1785560379200,
  "sessionId": "session-id",
  "clientId": "extension-abc",
  "payload": {
    "referenceCode": "482913",
    "reason": "Approve this client in FluxIQ before sending data."
  }
}
```

Display `referenceCode` in the client UI and wait. Do not send the reference
code back to FluxIQ.

**The message may repeat on one socket.** Each code lives five minutes
by default. When a code lapses while the client is still waiting on the same
socket, FluxIQ mints a fresh code and sends `server.pairing_required` again,
with a new `referenceCode` and no `credential`. Treat every such message as
replacing the code on screen; it is the same request, not a new one, and the
client should not reconnect to get a working code. The web panel swaps the
renewed code into its dialog silently. `FluxIQClientGatewayConnection` keeps
only the newest code in `pairingReferenceCode` and clears the previous code
when a new socket sends its hello, so a reconnect never shows the old socket's
code while the new one waits for an answer.

## Session Ready

After the user approves the global web-panel modal, FluxIQ sends:

```json
{
  "id": "server-message-2",
  "type": "server.session_ready",
  "protocolVersion": "0.1",
  "timestamp": 1785560381000,
  "sessionId": "session-id",
  "clientId": "extension-abc",
  "payload": {
    "sessionId": "session-id",
    "token": "session-token"
  }
}
```

Always replace the locally saved token with `payload.token`, including after a
successful reconnect. FluxIQ consumes and rotates the credential on every
reconnect, so the previous value stops working. Disconnecting ends the socket
session but does not remove client trust. Trust survives a FluxIQ restart,
expires after 30 days by default, and can be revoked in the panel under
Security > Devices and apps. A client that relaunches resumes with its saved credential:
no new approval is asked for.

When a credential ends, the gateway says how:

- **Revoked** by a person or by FluxIQ: the client receives `server.revoked`
  (`{ reason, message }`, with `reason` one of `ClientGatewayRevocationReason`),
  then `server.disconnect`, and the socket closes. That happens at once on a
  live socket, and again on any later `client.hello` that carries the revoked
  credential. No approval is offered. The client should discard the credential,
  stop reconnecting, show that it was revoked, and ask to pair again only when
  its person connects (a hello without a token). A reason the client does not
  know reads as revoked all the same. A client that ignores `server.revoked`
  still stops on `server.disconnect`.
- **Expired or refused**: the client gets `server.pairing_required` as usual,
  with `credential: "expired"` (its credential ran out unused) or `"refused"`
  (unknown, another client's, approved for another domain, presented again
  after it was replaced, or of a trust the client ended itself). The credential
  will not work again, so discard it. The request on that socket is a normal
  approval request.

A trust the client ended itself (`client.forget_pairing`, the hosted credential
teardown) is not answered with `server.revoked`: the socket gets only
`server.disconnect`.

## Client Messages After Approval

After `server.session_ready`, clients may send:

- `client.capabilities`
- `client.state_update`
- `client.snapshot`
- `client.recording_event`
- `client.action_result`
- `client.focus_project`
- `client.error`

### Project Focus

A session's project decides which `server.activity` reaches it: Core pushes a
build's or run's activity to the ready sessions that advertised
`fluxiq.activity` and are bound to that project or to none. Pairing binds the
pairing's project, and a reconnect binds none. A client that lets the person
choose a project sends the choice, so the activity of the project the person is
working in reaches it as it happens:

```json
{ "type": "client.focus_project", "payload": { "projectId": "project-id" } }
```

Core accepts it only from a ready session a person paired (never a managed
host's or a channel-scoped stand-in), and only for a project the approving
person may read in the domain the session declared at `client.hello`. It is
decided as reading that one project through the person's own paired program
calls is (`programs/automation-studio/api/project-focus/`): the person is read
from the identity source the paired program route reads (on a hosted tenant,
the host's platform identity, not the tenant instance's own), must be enabled
and have a role, and is narrowed to `programs.read` on the `paired-client`
channel; the project must exist and its domain must be the session's; and the
registry's IAM must allow the `projects` listing's action on the workspace and
on that project, the two decisions a listing makes before it keeps a project.
Another tenant's project is unknown to the instance and is refused the same
way. `"projectId": null` returns the session to the project it was bound to
when it became ready.

Core answers `server.project_focused` with `{ "projectId": ... }`, or
`server.error` with one of `CLIENT_GATEWAY_PROJECT_FOCUS_REFUSAL_CODES` and the
session's project unchanged: `project_focus.invalid`, `project_focus.not_paired`,
`project_focus.refused` (the person may not read it there, or it does not exist)
and `project_focus.unavailable` (Core could not decide). Both carry the
request's `id` as `correlationId`. A refusal is about the project, not the
connection: the session stays ready. Only the latest request a session sent is
applied and answered. The new project is also the one a token call naming no
project reaches, and the one a recording started without one is created in.

Send it only over a ready session, never from an offline queue, and again after
every `server.session_ready` while a choice is held, since each new session
starts at its pairing's project. An older Core ignores the message.

#### Activity follows current access

Only an instance's own projects' activity reaches its gateway. The activity
hub is process-wide, and a hosted process runs a runtime per tenant, so each
runtime hands its gateway an activity only when its own project catalogue lists
the activity's project (`programs/automation-studio/api/project-focus/own-project-activity.ts`):
another tenant's activity never reaches its gateway or its access check. Each
project id is read from the catalogue once (ids are minted unique), and a
deleted project's id is read again.

A session a person paired then hears a project's activity only while that
person may read it, asked with the focus question
(`client-gateway/service/project-focus/activity-delivery.ts`). The answer is
asked once per session and project (a focus's allowed answer counts) and
reused for every later activity, because it changes only when what it is
decided from changes. Core installs the focus authority again at each such
change, which voids every reused answer and re-decides each paired session's
own project at that moment, so losing access takes effect at the change, not
at the next activity and not on a timer. The changes are:

- an IAM store write in the instance's workspace or at the platform level
  (`iamStoreChanges`, announced by every `IamStore` write beside its
  `iam-change` audit record), which covers policies and hosted membership;
- a change of a person's role or enabled flag, a person removed, or a role's
  permissions, in the identity source the focus reads people from
  (`IdentityAccessService.directoryChanges`; a login is not one);
- a registration added to the program registry;
- a project removed from the catalogue (`AutomationStudioProjectRemovals`).

An answer whose question was still running when access changed is void and
asked again. Reused answers are decided without an IAM audit row
(`GlobalProgramApiRegistry.decideUnrecorded`, as a list decides its items under
one row): the gateway audits the events instead, `project_focus.access_ended`
and `project_focus.delivery_check_failed`. Each session's activity is
delivered in publish order; while anything waits on a session, later activity
waits behind it, and what waited during one question is decided together with
one question per project not yet decided. A session bound to no project hears
only the projects its person may read. Managed hosts and channel-scoped
stand-ins have no person to ask and are sent activity as before.

These change signals are in-process: a write made by another process (a
second web host process sharing the stores) is not announced, and the
identity directory announces only changes this process stores.

When the refused project is the session's own (focused, or bound at pairing),
the person's access has ended: their policy, membership or sharing was removed,
they were disabled, or the project was deleted. At that change Core stops that
project's activity, moves the session where a focus of `null` would take it (its
pairing's project, or none when that is the project lost), and sends once,
unprompted:

```json
{ "type": "server.project_access_ended", "payload": { "projectId": "lost-project", "currentProjectId": null, "message": "..." } }
```

A client that chose `projectId` drops the choice, falls back as it does for a
cleared choice, and shows `message`. When Core cannot decide (its IAM policies
are unavailable) it sends nothing and moves nothing: an outage never ends
access.

#### Chats that changed

A session a person paired is told, unprompted, when a chat that person may read
changed (a turn written, a reply finished, an ask raised, answered or expired,
a thread opened, renamed or deleted), so its chat reads the thread again on
the push instead of on a timer:

```json
{ "type": "server.conversation_changed", "payload": { "conversationId": "conversation-id", "projectId": "project-id" } }
```

It names the chat and its project and carries nothing that was said: the
client reads the chat through its existing reads (`list-conversations`,
`get-conversation`). It goes to every ready person-paired session whose person
may read the chat, whichever project the session is focused on, because a
paired client reads any project of its bound domain. A project's chat is
decided as `get-conversation` decides it for that person on the
`paired-client` channel: the person read and narrowed as for a focus, the
project in the session's domain, and the registry's IAM allowing
`get-conversation`'s action on that project
(`programs/automation-studio/api/project-focus/authority.ts`). The answer is
asked once per session and project and reused until access changes, at the
same changes that void the activity answers above. A change is sent only once
an answer allows it and discarded only on a denial or when the session goes
away or speaks for someone else. An answer that could not be made (an outage,
not a denial) or a delivery that failed keeps the change waiting in the
session's lane, and it is asked again after a wait of one second that doubles to
thirty, back to one once everything waiting is decided; a chat that changes
again meanwhile waits once. Each outage is audited once per session by kind
only (`conversation_push.check_failed`, `conversation_push.delivery_failed`).
No wait runs while nothing is undecided. A person's
panel thread (`"projectId": null` in the contract) is never sent: no paired
client may read one. Managed hosts and channel-scoped stand-ins hear none.

Only an instance's own chats reach its gateway: each runtime hands it the
committed changes of its own threads (`AutomationStudioConversations.signals`,
one per runtime, so one per tenant on a hosted process). The message skips the
session's outbound queue, is dropped on a closed socket, is not recorded in a
trace, and is never replayed after a reconnect: read the chats again once the
session is ready. The signals are in-process, so a write made by another
process serving the same workspace is not announced. A client that does not
know the type ignores it (Core's websocket client and older extension builds
both do), so it is sent without a capability.

A paired client's program call binds its project once, from its first
authentication (the body's `projectId`, or the session's project then) and
domain-gates it. On a guarded (hosted) server the caller is authenticated
again before dispatch; a focus that moved the session in between does not fail
the call, which still acts only on the project it was bound to, and the
registry's IAM decides it for the refreshed caller.

Clients may stream `client.snapshot` state frames at screenshot cadence when a
recording is active. FluxIQ batches those recording appends internally and
flushes the batch before finalizing the recording. Raw checkpoints remain
available for State View reconstruction, while proposal generation and importer
recording mappers receive compacted action-context state entries, including
`client.state_snapshot` observations, instead of every background frame.

Host UIs should use recording-summary listing for sidebars, project refreshes,
and proposal polling, then fetch one full recording only when a timeline,
inspector, or State View needs raw entries. Full recording payloads can include
many visual frame references and should not be part of routine refresh loops.

FluxIQ may send:

- `server.start_recording`
- `server.stop_recording`
- `server.capture_snapshot`
- `server.execute_action`
- `server.set_active_tab`
- `server.ping`
- `server.disconnect`
- `server.revoked` (the client's trust was revoked; see how a credential ends, above)
- `server.activity` (to a session that advertised `fluxiq.activity`)
- `server.project_focused` (the answer to `client.focus_project`)
- `server.project_access_ended` (the person lost the session's project; see Project Focus)
- `server.conversation_changed` (a chat the session's person may read changed; see Project Focus)
- `server.model_access_changed` (the session's person's model access changed; see below)
- `server.error`

### Model access that changed

A session a person paired is told, unprompted, when that person's model access
changed (a key added, removed, chosen or replaced, its availability changed,
or the provider refusing or answering it), so the client shows it when it
happens instead of reading on a timer:

```json
{ "type": "server.model_access_changed", "payload": { "modelAccess": { "status": "provider_refused", "message": "…", "key": { "name": "Work", "provider": "anthropic", "model": "…" }, "lastCall": { "outcome": "provider_refused", "atMs": 1794963959570 } } } }
```

`modelAccess` is the person's whole current `ModelAccessState`, the same one
the Secret Keys snapshot answers them, in the paired-client form: never a key's
id. Read it with `readClientGatewayModelAccessChanged` (or
`readModelAccessState` on `modelAccess`) and show `message` as it is; a state
that does not validate is not shown. Core sends it only when the state differs
from the last one it sent to that session, so a repeat is never sent, and only
to ready person-paired sessions: managed hosts and channel-scoped stand-ins
hear none. Each session has one lane, so states arrive in order and the last
one sent is never older than the last change. A state that could not be read
sends nothing and is audited by kind only (`model_access_push.state_failed`);
the next change reads it again. The message skips the session's outbound
queue, is dropped on a closed socket, is not recorded in a trace, and is never
replayed after a reconnect: read the state again once the session is ready.
Neither side runs a timer for it. A client that does not know the type ignores
it, so it is sent without a capability.

## Typed WebSocket Client Package

A program that hosts an environment does not speak the protocol itself. It uses
`createEnvironmentClient` from `@fluxiq/client-gateway-websocket`, which takes
the defined environment, a `connection` (the same `url` and `credential` shape
the SDK uses), and two functions: `capture`, which reports what the environment
shows now, and `perform`, which does one declared action. Read
[Defining an environment](../fluxnodes/guides/defining-an-environment.md) for a
full client. A short one:

```ts
import { defineEnvironment, environmentNodeId } from "@fluxiq/contracts/environment-nodes";
import { createEnvironmentClient } from "@fluxiq/client-gateway-websocket";
import { z } from "zod";

const environment = defineEnvironment({
  id: "notes",
  title: "Notes app",
  runtime: "desktop",
  attributes: {
    label: { weight: 60, showToModel: true, modelFormat: "quoted" }
  },
  identity: { idFrom: ["label"], sameNodeAt: 0.5, ambiguousWithin: 0.15 },
  actions: {
    open: { description: "Open a note.", params: z.object({ target: environmentNodeId() }) }
  },
  guidance: { instructions: "You are working a notes app. Each line is one note. Open a note to read it." }
});

const client = createEnvironmentClient(environment, {
  connection: { url: "ws://127.0.0.1:4777/client" },
  clientId: "notes-phone-1", // this device's own name, the same every time
  capture: () => ({
    settled: true,
    nodes: [{ ref: "note-1", attributes: { label: "Groceries" }, actions: ["open"] }]
  }),
  perform: (action, refs) => {
    console.log("asked to", action, refs["target"]);
    return {};
  },
  onPairing: (code) => console.log(`Approve this client in the panel. Code: ${code ?? "(none)"}`)
});

await client.start();
```

`clientId` is required: a stable name for this installation, kept the same across restarts, so the server keeps recognising the client. Without it a person would approve the client again on every reconnect.

With no credential the client asks to be paired and a person approves it in the
panel. `ws:` and `http:` addresses are accepted on this machine only. To name
another machine over a plain address, pass `allowUnencryptedConnection: true`.
It is off by default, it is never allowed with an API key, and it sends the
token in clear, so use it on a trusted local network only. Prefer `wss://`.
`createEnvironmentClient` refuses the `api-key` credential today.
`createTestEnvironmentClient`, from the same package, runs an environment with no
device and no socket, for tests.

The package is split by responsibility:

- `transport.ts`: connection, pairing/session events, token callbacks, and raw
  typed `send(...)`.
- `automation-studio.ts`: websocket-backed wrappers for Automation Studio
  recording methods.
- `messages.ts`: message construction/parsing helpers.
- `types.ts`: websocket constructor/event types.
- `index.ts`: public exports only.

The package exports protocol types from `@fluxiq/contracts/client-gateway` and
recording request types from `@fluxiq/contracts/automation`. It holds no
environment-specific behavior: what a given environment is, and how it acts,
comes from the environment definition the client is given.

## Recording Events

An environment client reports a person's own acts through the `record` option of
`createEnvironmentClient`. The environment's recording mapper turns each act
into a recorded event, and the environment definition produces the recording
domain that accepts it. Core stays environment-neutral. A hand-built recording
domain (`AutomationStudioService.registerRecordingDomain`) still exists as the
lower layer a defined environment compiles into; see
[Recording domains and importer internals](automation-studio-importing-repos.md).

For a registered FluxIQ IO input, clients may additionally include
`metadata.inputId` on `client.recording_event` or `client.state_update`.
The gateway bridge then routes the payload through the importer's IO adapter
instead of treating it as a raw domain event. An action input with an output
binding becomes an output-native policy candidate; a state input remains a
non-executable observation. The input ID must be registered for the active
recording domain or FluxIQ preserves the normal raw gateway behavior.

On the wire a recording is three client messages: start (`client.start_recording`),
domain events (`client.recording_event`) and stop (`client.stop_recording`).
Automation Studio rejects events whose `domainId` is not registered, whose
`eventType` is not allowed by that domain, or whose payload does not match the
registered schema. Accepted events are appended as domain events and can derive
observations, state deltas, and state checkpoints through the registered
reducers.

## Recording Start Sequence

Recording over WebSocket is project-bound.

1. The user opens Automation Studio in the web panel.
2. The person's current project is the one the recording goes into: the web
   panel writes it on every project or Flow switch and adopts it on load, and a
   paired client may set the same per-person value itself
   ([Current Project](#current-project)). It does not expire.
3. A paired client sends `client.start_recording`, a message of the protocol
   (`ClientGatewayStartRecordingRequest`, from `@fluxiq/contracts/client-gateway`).
   The package has no class that builds it for you; an environment client is made
   with `createEnvironmentClient`.
4. FluxIQ resolves an optional operator+client project override first and then
   that operator's default project. It cannot use another operator's context.
   FluxIQ creates the recording there, marks the client session as recording,
   and the web panel opens the recording timeline in the main workspace area.
   Once the recording is open, FluxIQ acknowledges the start by sending the
   client `server.start_recording` with its `recordingId`, unless a
   `client.stop_recording` for that recording has already arrived. Messages the
   client sends while the start is still being handled wait for it, so they
   reach the recording that start opens. A message that arrives when no
   recording is open is discarded and audited under the recording id it names.
5. If the person has no current project, FluxIQ rejects the request, sends
   `server.error` with code `recording.project_required`, and the web panel
   shows a modal telling the user to open a project first. A start that names
   another project than the current one is refused with
   `recording.project_context_mismatch`.

The current project is the person's lasting choice, written on every switch
rather than by an open page, so it has no expiry. The guard lives where the
value is set: IAM and the domain decide each write, a client bound to one
project can set no other, and clearing it is an explicit write. A refusal's
metadata names the current project in `activeProjectId`, or null when there is
none.

## Web Panel APIs

The global web shell uses these authenticated endpoints:

- `GET /api/client-gateway/snapshot`
- `GET /api/panel/changes`, the panel's one change stream (Server-Sent
  Events; it replaced the older `GET /api/client-gateway/changes`). Its
  `gateway` event, `{ "version": n }`, is sent each time this caller's own
  filtered view of pairings and clients changed, only to a caller the snapshot
  route would serve, and never carries a kind, a code, a token or which client
  it was. The same stream carries the panel's `conversation` and `activity`
  events ([client gateway architecture](../architecture/automation-studio/client-gateway.md#how-the-panel-hears-pairing-and-client-changes)),
  and a `context` event (`{ "version": n }`) after each committed write
  of the person's current project or Flow, to that person's own streams only,
  panel and paired client alike: read the snapshot again to follow the switch.
- `POST /api/client-gateway/approve-pairing`
- `POST /api/client-gateway/dismiss-pairing`

Clients do not call these HTTP endpoints. They are for the signed-in web panel.

## What A Paired Client Calls On The Program Route

A paired client's credential is a bearer token on `/api/programs/<programId>/<endpoint>`
for a fixed allowlist (`PAIRED_CLIENT_ENDPOINTS` in
`packages/fluxiq/src/server/program-route/program-route.ts`; the
[client gateway architecture](../architecture/automation-studio/client-gateway.md)
lists every endpoint). Keys, settings and making or managing projects stay in
the panel for every client: a token is refused `create-project`,
`rename-conversation`, `delete-conversation` and every Secret Keys write, the
person's own model key included, with
`403 { "ok": false, "error": "This endpoint is not available to a paired client." }`,
and a client opens the panel for them. It reads what it shows:

- `POST /api/programs/automation-studio/projects`: the projects it may use, as
  `{ projects: [{ id, name, updatedAt }] }`.
- `POST /api/programs/secret-keys/snapshot`: whether a model key opens, as
  kind, provider, enabled and availability, with no key id.
- `POST /api/programs/identity-access/get-my-preferences` (or `GET`) with an
  empty body (`{}` or none): its person's own starting humanness, as
  `200 { "ok": true, "payload": { "startingHumanness": 40 } }`, or `null` when
  the person set none. Any field in the body is refused with
  `403 { "ok": false, "error": "A paired client's read of its person's preferences may not carry userId.", "errorCode": "authorization.forbidden" }`
  (naming the first field). Changing it (`update-my-preferences`) is the
  panel's.

## Current Project

The panel and a paired client share one current project and Flow per person.
Both call, with a paired client's bearer credential or the panel's
session:

- `POST /api/client-gateway/automation-studio-context` (add
  `?domainId=<id>` when the page is scoped to a domain; a paired client's
  domain always comes from its own binding). Body:
  `{ "activeProjectId": string | null, "activeFlowId"?: string | null }`. Ids
  are trimmed, an empty `activeProjectId` means none, and `activeFlowId` is
  dropped when there is no project. A paired client writes the same
  per-person slot the panel writes, keyed by the person, and must not send
  `clientId`:
  `400 { "ok": false, "error": "A paired client sets the person's current project for itself, so it names no clientId." }`.
  A client bound to one project may set only that project; any other, or a
  clear, is
  `403 { "ok": false, "error": "This browser was connected for one project only, so it cannot switch to another. Switch projects in the FluxIQ panel, or connect the browser again without choosing a project." }`.
  IAM decides each call on the project, or on the Flow when one is named.
  Other refusals: 401 `Authentication required`; 403 `Selected project is not
  available in this domain.`, `Selected Flow is not available in this
  project.` or an IAM denial; 409 `A newer context selection has already been
  requested.`; 400 for a bad body. Success is
  `200 { "ok": true, "payload": WorkspaceRuntimePresentation }` with
  `cache-control: private, no-store`; `payload.automationStudio` holds
  `activeProjectId`, `activeFlowId`, `updatedAt`, `contextCount` and
  readiness, and a paired client gets the restricted view with no host paths.
- `GET /api/client-gateway/snapshot` reads the slot back as
  `payload.webRuntime.automationStudio.activeProjectId`, `activeFlowId` and
  `activeProjectName`, for the panel and paired clients alike. A bound client's
  snapshot shows only its bound project.
- `POST /api/client-gateway/first-project` makes the person a first project
  when they have none, for a paired client or the panel. The panel on a page
  with no domain reads its own unscoped projects; a paired client with no
  domain gets none.

See the [client gateway architecture](../architecture/automation-studio/client-gateway.md)
for how the panel restores and follows this value.

## Smoke Test

Run:

```bash
pnpm --filter @fluxiq/web mock:client
```

The mock client connects, prints the reference code from
`server.pairing_required`, and waits for approval in the web panel.

## Notes

- The WebSocket listener is bound to the shared web runtime in
  `apps/web/src/lib/fluxiq.ts` so it sees the same in-memory gateway state as
  the web API routes.
- Trusted-client state is stored under the framework program-data area in
  `programs/client-gateway/trusted-clients.json`. This location participates in
  the broader `.fluxiq` storage migration planned separately.
- The Node WebSocket adapter lives at
  `apps/web/src/server/client-gateway-websocket.ts`.
- Hosts can provide their own adapter as long as they attach accepted sockets to
  `ClientGatewayService.connect()` and forward text frames to `receiveRaw()`.
  A hosted adapter should also pass `peer` to `connect()`, call
  `setPairingLimits()` at start, and report its own refusals through
  `recordTransportEvent()`, as the Node adapter does.
- The transport's checks are covered by
  `apps/web/src/server/tests/client-gateway-websocket.test.ts` (Origin rule,
  limits, drain over loopback) and
  `apps/web/src/server/tests/client-gateway-websocket-wss.test.ts` (`wss://`
  through a Node TLS proxy standing in for Caddy, under the `service`
  profile, with a self-signed certificate made by `openssl` at test time).

## Web Pairing Queue

The global web pairing surface uses the shared Modal and presents one active
request at a time. Multiple pending requests remain queued and advance only
after the current server action succeeds. Approve and reject are not optimistic:
a network or server failure keeps the request visible with its error.

The panel reads the snapshot when its change stream (`GET /api/panel/changes`)
opens or reopens and once per `gateway` change it signals; it reads on no timer. A visible
pending request shows a live expiration countdown from a local one-second tick
that reads nothing. While the stream is down the prompt says so. Dismissed codes
are locally bounded to prevent an already rejected snapshot from flashing back
before gateway persistence catches up.