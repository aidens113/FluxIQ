# Automation Studio Client Gateway

[Back to the Automation Studio overview](../automation-studio.md)


Automation Studio can also receive evidence and dispatch actions through the
global client gateway. This is the framework-side boundary for any
WebSocket-capable recorder or action executor. Browser extensions are one
client type, but the protocol is deliberately generic so desktop recorders,
CLI workers, mobile clients, and importer-owned automation clients can connect
without importing FluxIQ directly.

The reusable gateway lives under `packages/fluxiq/src/client-gateway/`:

- `contracts.ts` defines the versioned JSON protocol, client capabilities,
  session records, pairing challenges, audit entries, and a socket interface
  that hosts can back with any WebSocket implementation.
- `service.ts` separates transient socket sessions from persisted trusted-client
  identities. It owns approval references, hashed rotating credentials,
  expiry/revocation, outbound messages, command/result correlation, timeouts,
  heartbeat messages, and gateway events.
- `@fluxiq/client-gateway-websocket` is the client half of the gateway for
  WebSocket-capable recorders and executors. It re-exports the same protocol
  types as `fluxiq/client-gateway` and the same Automation Studio recording
  request types as `fluxiq/automation`. Its Automation Studio facade
  mirrors direct-import method params such as `createRecording`,
  `appendRecordingEvent`, `appendRecordingDomainEvent`, and
  `finalizeRecording`, but implements them by sending websocket messages.
  Beside the transport, message helpers and facade, it owns the reconnecting
  connection, the offline outbox, in-flight command reconciliation, host-lease
  fencing, a storage-area port and the session-picking rule (see
  [Client half](#client-half)). The public `index.ts` stays an export doorway
  rather than the implementation.

Automation Studio consumes the gateway through
`packages/fluxiq/src/runtime/recording/client-gateway/bridge.ts`.
The bridge converts client messages into canonical Studio artifacts:

Recording start carries an explicit demonstration description, persisted as
`RecordingSession.description`. Core rejects a missing or blank description at
the start/create boundary, including server-initiated client capture. Existing
recordings may lack this field and remain readable; `update-recording` can add
or edit it without changing their timeline. A recording name or note cannot
substitute for its description.

Recordings are optional supporting inputs to a Flow's written task. The task's
instruction inventory links described finalized recordings through
`linkedRecordingIds`; Core checks the recording's project ownership and evidence
readiness before authoring. Recording proposal inspection does not authorize
direct executable Flow or reusable-node activation. Persisted run and resume
require the owning Flow's current active task instructions even without model
intervention. Paired clients receive closed diagnostic codes for missing
instructions or invalid supporting evidence and can open the correct editor.

- `client.recording_event` is accepted only when its `domainId` and `eventType`
  match a registered `RecordingDomainDefinition`; accepted events become
  `domain_event` timeline entries and may derive observations, state deltas,
  and state checkpoints.
- A `client.recording_event` or `client.state_update` whose metadata names an
  `inputId` registered for the domain goes through `AutomationStudioIoRecorder`
  instead. An action input with an output binding becomes an `action` entry;
  any other input becomes an `input.<role>` observation. The entry's metadata
  is `domainId`, `inputId`, `inputRole`, `envelopeId` and `policyEligible`,
  plus two keys naming the event it came from. `eventId` is the recording
  event's own top-level `eventId`; an event without one gives the entry none,
  even when the client's metadata names an `eventId`. A state update has no
  `eventId` of its own, so its entry has one only when its metadata names one.
  `sourceId` is the event's
  `sourceId`, or `client.<clientId>.events` (`.observations` for a state
  update); a `sourceId` in the client's own metadata takes precedence. Each is
  kept verbatim and only as a non-blank string, and nothing else from the
  client's metadata reaches the entry. The entry's top-level `sourceId` stays
  `input.<inputId>`, and a recording mapper is not shown top-level fields, so
  a mapper that links an entry to a later event reads `metadata.eventId` and
  `metadata.sourceId`.
- `client.state_update` and `client.snapshot` become `observation`
  timeline entries.
- `client.start_recording` is accepted only when the approving operator has a
  current Automation Studio project. Context is isolated by operator and can be
  overridden for a specific client. Since t1095 it is the person's lasting
  current project ("One current project per person", above): the panel writes it
  on every switch and adopts it on load, and a paired client may set it for
  itself; it no longer expires (`AUTOMATION_STUDIO_CONTEXT_LEASE_MS`, a
  five-minute staleness guard for a Studio page that vanished, is gone, since
  the value no longer says that a page is open). With no current project the
  gateway sends `server.error` with `recording.project_required` and the web
  panel surfaces a modal instead of silently dropping the client request; a
  start naming another project than the current one is refused with
  `recording.project_context_mismatch`. `activeProjectId` in the refusal
  metadata names the current project, or is null when there is none
  (`resolveClientRecordingProject`, `apps/web/src/lib/automation-studio-context.ts`).
  A local engine (`fluxiq dev`, the `local` IAM profile) serves its owner alone
  and has no person's current project, so its runtime installs
  `ownerProjectRecordingContext`: a start that names no project goes into the
  FluxNodes project, where a FluxNode run with no `context.home` lives and may
  name the recording as evidence (`fluxnode/run-context/admission.ts`; only the
  local owner names recordings there). A host that serves people installs its
  own provider over it. Every refusal of a client's start carries
  `metadata.recordingId`, so the client hears which start it was. A start for
  the recording the client already has open is acknowledged again and makes
  nothing.
- `client.stop_recording` is carried out only for a recording the client made:
  its open one, or one whose `metadata.clientRecordingOwner` is the client's
  owner key (written after the client's own metadata, so a client cannot name
  it). Any other is refused with `recording.not_open_here`, in the same words
  whether or not the recording exists. Once the recording is finished
  (finalizing is idempotent, so a Stop asked again is answered again) the
  client is sent `server.stop_recording` naming it, unless a newer recording of
  the client opened meanwhile, which that word could be taken to stop. A
  finalization that fails is answered with `recording.stop_failed`. The client
  library (`createEnvironmentClient`: `startRecording`, `stopRecording`,
  `onRecording`, `recording()`) waits for these words, and records a person's
  act only into the recording going, sending none when there is none.
- `server.execute_action` waits for `client.action_result`; resolved action
  results are appended as `action` timeline entries when a client recording is
  active. A result may carry a structured `failure` record. The runtime
  transport keeps it on the command result and on the `command.result` runtime
  event only when `parseAutomationStudioFailureRecord` accepts it.
  While a command is pending, only the transport session it was dispatched to
  may settle its promise and publish its action-result event. A known pending
  command ID supplied by another ready session leaves the original deadline
  and pending command intact and emits no action-result event. Results for
  unknown or expired command IDs retain the existing event behavior, but those
  events are unbound client reports, not authoritative performed-command
  receipts. Context-free commands keep their in-memory compatibility path.
  An explicit third argument to `executeAction` selects the durable path:
  `{ context, signal? }` must contain an opaque context issued by the local
  Automation Studio `commandContexts` collaborator for an actual stored live
  queued/running/waiting project session and its root Flow. JSON, copied
  prototypes, client fields and model metadata cannot issue one. The production
  gateway resolver opens a lease from the program's existing private project
  pool; missing storage, foreign issuers, changed session/Flow or malformed
  supplied options refuse without falling back to context-free dispatch.
  It freezes and hashes the complete original bounded JSON request, commits
  the selected real client/session command claim before any queue/socket send,
  and rechecks readiness and cancellation before a checked socket send.
  A matching closed result is privately reserved; a receipt containing
  only owner/status/hash/server-time fields commits and is read back before
  public completion or its bound action-result event. No raw parameters,
  result payload, page data or tokens are stored in this ledger. Result hashing
  covers the complete parsed live acknowledgement, including opaque evidence,
  but does not independently establish
  that an untrusted client performed the requested effect or semantic outcome.
  Claims, requests and receipt records retain their small-record canonical hash
  limits (256 KiB, 65,536 nodes and depth 64). Opaque results use the same
  canonical SHA-256 encoding with plain-data, descriptor, cycle and depth safety,
  without applying those private byte/node ceilings to a page snapshot. Incoming
  byte admission remains the transport's deployment-configurable policy; trusted
  integrations calling `receive` directly own the corresponding input admission.
  The digest streams the entire canonical document rather than buffering an
  extra encoded result, omitting evidence or hashing a prefix. Work is proportional
  to admitted data plus object-key sorting; depth bounds the traversal stack.
  Durable intake and the required completion observer use the same full-result
  digest, and only its hash enters the receipt. A failed result over 256 KiB
  therefore remains a failed result with a genuine receipt, rather than becoming
  unknown solely because its evidence is larger than a claim record.
  Unknown, cancelled or timed-out client results, missing answers, disconnects
  and uncertain sends remain `outcome_unknown`. Same-key pending/unknown
  reconciliation never resends; a committed receipt with no persisted usable
  payload returns `result_unavailable`, not a fabricated extraction result.
  `close()` stops action admission, drains pending durable accounting and
  closes leases before host teardown closes the program SQL pool, preserving
  cleanup failures. Existing Flow/domain/runtime dispatchers still use the
  context-free path: executor-issued invocation propagation, same-run durable
  admission/recovery/resume fences and candidate performed-subject evidence
  are separate unfinished joins. Child Flow context issuance is not enabled.

    The separate, unwired CLOSED command-run foundation reserves only one command
    per registered root-session scope. Storage-issued admissions authenticate
    against the exact store lease; informational observations never authorize
    continuation. Admission scans the project in deterministic pages of128,
    bounded to4096 claims,4096 receipts,4096 unknown rows and12288 mutation
    proofs, validating complete historical joins and orphan inventories.
    Corruption or overflow anywhere in that project conservatively refuses;
    the bounded scan can still be costly and is not an indexed run projection.
    The trusted UoW admission check runs in the same transaction before replay
    or insertion, so separate owners cannot both claim distinct first commands.
    Fresh or reconstructed same-run scopes refuse any prior claim, including
    committed receipt-only claims. A live scope can reconcile its exact first
    command after cancellation, but success, receipt JSON and reconciliation
    cannot authorize a second command or clear its sticky continuation block.
    Each controller retains its run reservation through scoped close and failed
    opens, so replacing a handle cannot clear private uncertainty before a claim
    was persisted; that controller cannot reopen the identical project/run.
    Close invalidates admission and waits owned operations before releasing
    storage. This is not wired to gateway, executor, Runtime or domain paths;
    actual invocation issuance, outcome consumption and every progression,
    recovery and resume fence remain required before Flow durability is enabled.
- `client.action_progress` (`ClientGatewayActionProgress`, t1099) is a running
  command saying what it waits on, so a person's live status line can tell it:
  `{ commandId, kind, reason?, seconds? }`, `kind` one of `humanness`,
  `page_loading`, `site_pace`, `retrying` or `acting` (the wait is over), and
  `reason` a closed set Core words; it never carries page data. A client sends
  one only for a wait still going after about 400 ms; the command's
  `client.action_result` ends every wait, and an older Core ignores the message.
  The gateway reads it into the contract's closed shape
  (`client-gateway/service/action-progress/reading.ts`): no non-empty
  `commandId` or an unknown `kind` drops it, while an unknown `reason`, or a
  `seconds` that is not 0..600 once rounded, drops only that field. It is
  relayed (`ClientGatewayService.actionProgress.subscribe`) only when it names a
  command the gateway still awaits from the session that sent it -- an
  ordinary pending command, or a durable one in its `waiting` phase -- and is
  otherwise dropped without a word to the client; it is not a gateway event
  and nothing waits on it. The runtime transport (`ClientGatewayRuntimeTransport`)
  remembers, for each command it sends, the unit of work (build or run) whose
  async context sent it (`runtime/automation-activity/progress/`,
  `bindAutomationStudioActivityStatus`, which captures the whole context so
  the event names the same agent) and forgets it once the command settles. A
  progress on a remembered command becomes a status-only activity event on
  that unit (`emitAutomationStudioActivityStatus`: no `detail`, the unit's last
  phase) in Core's words: "Waiting for the new tab to load" with `status:
  { kind: "page_loading", text: "a new tab opened" }`, "Trying again: the page
  changed before the press", "Slowing down: spacing page loads on this site";
  `humanness` has no text, and the client's `seconds` is carried. `acting`
  after a wait sends a `status`-less event labelled with the row the unit had
  started (its step or act), else "Working on the page". A repeat of the last
  thing said for the command adds no event. Under a trace the message is
  recorded with the trace its command was sent from, its disposition
  `progress_relayed` or `progress_dropped` from the gateway's state alone, so
  replay records the same; the matcher and the state engine feed it back in
  recorded order like any input and never read it as the command's answer.
- `server.start_recording` and `server.stop_recording` are mirrored to the
  client while the canonical `RecordingSession` remains owned by FluxIQ.
  `server.start_recording` also acknowledges a start the client asked for, as
  described below.

A client's start is ordered with the messages that follow it, and the bridge
does that ordering rather than the host. The WebSocket host handles one
socket's frames concurrently. Opening a recording takes two awaits: the
operator's project context, then `createRecording`, which writes the session
to the store and the project. Under load, a recording event sent right after
`client.start_recording` could otherwise reach the bridge before the recording
exists and be discarded, taking the earliest actions of the recording with it.
So the bridge registers a pending start for that client before its first
await. Every `client.recording_entry`, `client.recording_event`,
`client.snapshot`, `client.state_update`, `client.error` and
`client.stop_recording` from the same client waits for that start to settle
before it looks for an open recording:

- **The start opens the recording.** Core acknowledges it with
  `server.start_recording`, carrying the recording ID, project, task and
  domain, so a client can hold its first messages until Core can take them.
  The acknowledgement is sent only after the recording is open. It is not sent
  to a client that has already sent `client.stop_recording` for that
  recording, because telling it to start would restart a recording it has
  ended.
- **The start is refused or throws.** What waited is discarded and audited like
  any other discard, under the refused recording's ID. The refusal itself still
  reaches the client as `server.error`.

Serializing the host instead would hold every message behind slow appends and
leave other hosts and in-process callers racing, so the rule lives beside the
"open before append" rule it protects.

A client's recording messages are stored in the order the gateway received
them from that client, and the bridge keeps that order for the same reason.
Every `client.recording_entry`, `client.recording_event`, `client.snapshot`,
`client.state_update` and `client.error` joins one chain per client before the
bridge's first await. It is stored only once every message that client sent
before it has been handled:

- **A failed append** fails that message's own receive. The next message is
  still stored.
- **Different clients** do not wait for one another.
- **A start**, from the client or from the web panel, opens its recording only
  once every message that client sent before it has been handled. A message
  received before a start is never stored in the recording that start opens.
- **Stop**, from the client or from the web panel, waits for the chain as it
  stands when the post-stop drain ends. A message received before then is stored,
  not discarded. One received later still races finalization, and is counted as
  discarded if it loses. Stop closes only the recording it stopped: one started
  while it drains or finalizes stays open.

The bridge buffers high-frequency recording timeline writes before persisting
them. State snapshots captured at screenshot cadence are flushed in bounded
batches and are synchronously drained before recording finalization, so Stop
Recording does not wait on one read/append/write cycle per frame. The queue is
written before anything is appended directly: a `client.recording_event`, a
`client.state_update` naming a registered input, the marker for a
`client.error`, or a resolved action result. A snapshot is therefore never
stored after an entry that arrived after it, and the timeline's order is the
order of arrival.

Raw recording data remains complete, but full `client.state_snapshot` payloads
are stored as recording-owned project objects when object storage is enabled.
The timeline observation keeps a lightweight `payload.stateRef` plus metadata,
and `get-recording` hydrates the referenced `StateSnapshot` only when the full
recording is opened.
When the web panel initiates stop, the bridge also allows a short post-stop
drain window before finalization. This gives websocket clients time to send
their final action-adjacent screenshots or state observations after receiving
`server.stop_recording`, so the finalized recording timeline is complete when
the user later opens the Proposal Generator.

Once a recording is finalized it is immutable, so a message that arrives after
that cannot be kept. The bridge does not discard one in silence. Every
discarded `client.recording_event`, `client.recording_entry`,
`client.snapshot` and `client.state_update` is counted against the recording
it was meant for and written to the gateway audit log, which the Connected
Clients view already surfaces. A message that names its own recording, as a
recording event or entry can, is attributed to that recording. Otherwise it is
attributed to the last recording the client had closed or had refused. A
`client.state_update` that says `recording: false` is page state from a client
that is not recording, so dropping it loses nothing and is not counted:

- `recording.action_discarded` is recorded for *every* discarded message that
  would have become an executable action entry. Each one is a piece of the
  user's work the client believes it recorded and Core does not have.
- `recording.event_discarded` is recorded *once* per closed recording for
  discarded evidence. A page unloading after Stop legitimately emits a trail of
  observations, and an entry per event would teach the reader to ignore all of
  them. Later evidence discards are counted instead, and the running
  `discardedEvents` and `discardedActions` totals ride on the metadata of the
  next entry written for that recording.

The same accounting covers the moment between finalization and the bridge
closing the recording. Stop finalizes the recording in the service before the
bridge forgets it, so a message arriving in between still finds the recording
open and the service refuses its append. That applies to a
`client.recording_event`, a `client.state_update`, the marker for a
`client.error`, and a queued `client.recording_entry` or `client.snapshot`
whose flush lands late, whether a timer or a caller started the flush. The
service's refusal carries no code, so the bridge recognises it by re-reading the
recording's `endedAt` and reports the message as discarded, attributed to that
recording. Letting the refusal escape would fail the gateway receive, and the
WebSocket host would answer with a `server.error` coded
`gateway.receive_failed`, which a client is entitled to read as a failed
connection. Any other append failure still fails the receive.

A message that nests deeper than the gateway can handle is refused to the client
that sent it, as a `server.error` coded `gateway.message_too_deep`. The session
and every other client go on, and a command whose answer was refused so is read
as unanswered, never as one that did nothing.

Both entries carry the recording ID, the event type and the input ID. When the
recording is the one the client last closed, they also carry the project and
how long after finalization the message arrived. Nothing is sent back to
the client. `server.error` is the only wire frame the gateway has for this, and
a client is entitled to read one as a failed connection, so telling a recorder
that its action was lost needs a protocol addition rather than a reused error
code.

There is no push notification that a recording has been finalized. A consumer
that must not read a recording before it is closed polls `get-recording` or
`list-recordings` for `endedAt`. Finalization is the last write the bridge
makes — it runs after the post-stop drain and after the queued appends are
flushed — and appends are refused once it has happened, so a recording that
reports `endedAt` is complete and will not change.

While a recording is active, Core updates in-memory state and cheap recording
index counts instead of rewriting the full screenshot-heavy recording document
for every append batch. Finalization writes the full recording and event
timeline once. Stop/finalize API responses return recording summaries; clients
should call `get-recording` only when they need the full raw timeline.

Project refreshes should request recording summaries
instead of full recording sessions. Summaries include IDs, timestamps, status,
and event/note counts without replaying screenshot-heavy timeline entries.
Views that need the raw timeline or State View source data load the selected
recording through `get-recording`.
The client gateway view must not generate proposals automatically after stop.
The workspace-level gateway monitor refreshes the finalized recording once,
opens or keeps the timeline available, and lets the manual `Generate Proposal`
action open the Proposal Generator. No proposal artifact exists until
generation has actually been requested.

The protocol starts with:

```text
client.hello
server.pairing_required
web panel approve
server.session_ready
```

Paired clients can then send generic state updates, snapshots, recording events, action
results, and errors. FluxIQ can send start/stop recording, capture snapshot,
set active tab, ping, disconnect, revoked (see "Revocation, refused credentials
and relaunch" below), and execute action commands. Every message is
versioned JSON with an ID and timestamp; action commands include a command ID
so results can be correlated.

The web app starts a concrete WebSocket listener from the shared
`apps/web/src/lib/fluxiq.ts` runtime singleton when
`FLUXIQ_CLIENT_GATEWAY_ENABLED` is not `false`. The default development
endpoint is:

```text
ws://127.0.0.1:4777/client
```

`packages/fluxiq/src/server/client-gateway-websocket/` (`fluxiq/server`, started by apps/web through `apps/web/src/server/client-gateway-websocket.ts` and headless by `fluxiq dev`) owns the dependency-free Node
WebSocket adapter. It accepts upgrade requests, validates configured origins,
attaches sockets to `ClientGatewayService.connect()`, forwards incoming text
frames to `receiveRaw()` without waiting for one frame to be handled before the
next, and relies on the service to serialize outbound
messages through the provided socket. Startup is intentionally bound to
`getFluxIQ()` rather than an independent instrumentation runtime so app API
routes and the WebSocket listener share the same in-memory gateway sessions.

Importing repositories or production hosts can still provide their own socket
adapter. The framework package only requires a `ClientGatewaySocket` with
`send()` and optional `close()` methods.

Automation Studio exposes framework API endpoints for the editor:

- `client-gateway-snapshot`
- `revoke-client-trust`
- `start-client-recording`
- `stop-client-recording`
- `capture-client-snapshot`
- `execute-client-action`

The web shell exposes global client-gateway endpoints:

- `GET /api/client-gateway/snapshot`
- `GET /api/panel/changes`, the panel's one change stream (Server-Sent
  Events; see "How the panel hears pairing and client changes" below)
- `POST /api/client-gateway/approve-pairing`
- `POST /api/client-gateway/dismiss-pairing`

A paired client's credential is also an HTTP bearer token, on three routes
only, and each holds it to the domain its pairing bound (below).
`GET /api/recordings` accepts it for the extension's recordings list, and lists
for a token only the recordings of that domain's projects
(`listRecordingSummaries({ domainId })`); a URL naming another domain is
refused. `PUT /api/programs/automation-studio/state-assets/<projectId>/<sha256>`
accepts it for a recording's screenshots, and stores nothing in a project
outside that domain. The program route, `/api/programs/<programId>/<endpoint>`, accepts it on exactly
these endpoints, which are what the extension's panel needs to talk to FluxIQ,
stop a run, and use its automation and recording controls.

**Configuration stays in the panel (t1095).** Keys, settings and making or
managing projects live in the panel for every client (user, 2026-11-27); a
client shows the work and keeps its chat. So no token makes a project
(`create-project`), renames or deletes a thread (`rename-conversation`,
`delete-conversation`), or writes any key, the person's own model key included
(`save-model-key`, `replace-model-key`, `remove-model-key`, allowed t928 to
t1095). Each is refused with 403 "This endpoint is not available to a paired
client." before any handler runs, and a client opens the panel for it. Under
`service`, `FluxIQBrowserSession` refuses the key writes as well. A client
reads what it shows: the projects it may use, whether a model key opens, and
its person's own starting humanness. The endpoints:

- Automation Studio: `list-conversations`, `open-conversation`,
  `get-conversation`, `append-turn`, `answer-ask`. `open-conversation` takes
  `fresh: true` for a New chat: a new open thread for the subject rather than
  the open one continued, and `list-conversations` with no `projectId` lists
  every thread the caller may see across the domain's projects
- Automation Studio, the project switcher: `projects` (`programs.read`,
  `read`), narrowed to an empty body and projected to each project's `id`,
  `name` and `updatedAt`, never its owner
- Automation Studio: `list-runtime-sessions`. Stop, Take over and Hand back are
  no longer program endpoints (t1114): a client stops or holds a run through the
  FluxNode API (`runs/{id}/stop`, `runs/{id}/control`), reached through the
  authenticated FluxNode mount, and only for runs it started
- Automation Studio, automation panel: `list-flow-summaries`, `list-flow-runs`,
  `get-flow-run-detail`, `list-flow-adaptations`, `export-run-dataset`,
  `generate-recording-proposal`,
  `review-recording-flow-proposal`, `remove-recording-entry`
- Automation Studio, a task's attempts: `get-task-attempt` and
  `list-conversation-task-attempts` (`programs.read`, `read`; not narrowed or
  projected: a result's rows are what `export-run-dataset` already answers). See
  [Reading an attempt back](llm-flow-bootstrap.md#reading-an-attempt-back)
- Carrying an attempt on and running a task again are FluxNode runs (resume with `addBudgetUsd`, start by
  name), through the FluxNode mount; their program endpoints are gone (t1114)
- Automation Studio, the subflow library: `list-project-parts` and `get-project-part`
  (`programs.read`, `read`), `save-project-part` (`flows.write`, `authoring`; narrowed to
  `projectId`, `flowId`, `subflowId`, `name` and `purpose`). Running a part has no endpoint
  since t1114. See
  [The subflow library](subflow-library.md)
- Automation Studio, recording controls: `get-recording-capture-policy`
  (`programs.read`, `read`; not narrowed or projected, below)
- Secret Keys: `snapshot`, projected (below)
- Identity Access: `get-my-preferences` (`programs.read`, `read`; t1095), the
  approving person's own starting humanness, so a client starts a task at the
  pace the person chose in the panel. Narrowed to an empty body: any field,
  the person's own id included, is refused with 403 ("A paired client's read
  of its person's preferences may not carry <field>.") before the handler
  runs, and the person is always the session's. Projected to exactly
  `{ startingHumanness: number | null }`. `update-my-preferences` stays the
  panel's. Under `service` it is allowed by `FluxIQBrowserSession`'s
  `SessionOwnPreferencesRead` on the person's own user alone

**The recording-capture policy is Core's (t728).** What a recording may capture
is defined once in `@fluxiq/contracts/automation`
(`packages/contracts/src/recording-capture/`), re-exported for browser code by
name from `fluxiq/automation/nodes`, never the Node barrel. A policy is
`{ captureInputValues, captureSnapshots, captureMutations: { allowed, default },
directRequests: { allowed } }`. `AUTOMATION_STUDIO_DEFAULT_RECORDING_CAPTURE_POLICY`
(deep-frozen) allows all three capture switches, on by default, and does not
allow direct requests. `clampAutomationStudioRecordingCaptureSettings(requested,
policy)` returns the effective `{ captureInputValues, captureSnapshots,
captureMutations, directRequests }`: a switch the policy forbids is `false`; an
allowed one takes the requested boolean, or the policy's default when the
request has none (or a non-boolean); `directRequests` is true only when the
policy allows it and the request asks for exactly `true`. A client clamps what
the person chose against the policy it read, so no setting reaches past it.
`get-recording-capture-policy` takes `{ projectId?: string | null }` (a trimmed
non-empty string, else `null`) and answers `{ policy }`. Today it answers the
default for every project: the per-project seam is the optional
`recordingCapturePolicy(projectId)` on `AutomationStudioApiDependencies`, which
`registerAutomationStudioApi` does not yet set. A paired client reaches it under
the project-domain gate like every allowlisted endpoint.

**What a pairing approves.** A person approves a browser for their own
account in one domain, not for one project. The approval carries only the
pairing reference and the approving person (`POST
/api/client-gateway/approve-pairing` reads `pairingCode` and nothing else), and
the durable trust record holds the client, its type and name, that person and
the domain the client declared when they approved it (`domainId`, null for
none), with no project (`client-gateway/service/pairing-flow.ts`,
`trusted-clients.ts`). A session's `projectId` is its current context, the
project a recording started under; it moves, and is not restored from the
trust record on reconnect. With none open in the panel, a paired browser works
in that person's own latest project in its domain, chosen by the owner the registry
recorded and never another person's (`programs/automation-studio/api/person-project.ts`,
read by the bearer snapshot, which makes nothing). A browser or a panel chat with no project
at all asks `POST /api/client-gateway/first-project` (paired clients and the panel alike,
t1095), which makes a first one through the registry, so `studio:CreateProject` is checked
and the owner recorded; a refusal leaves it with none. The panel on a page with no domain
passes `unscoped`, so `person-project.ts` reads the panel's own unscoped project list; a
paired client with no domain still gets none.

**One current project per person (t1095).** The panel and every paired client of a person
read and write one current project and Flow: the per-person slot behind
`POST /api/client-gateway/automation-studio-context` (body
`{ "activeProjectId": string | null, "activeFlowId"?: string | null }`, `?domainId=` when the
page is scoped). A paired client may now call it and writes that same slot, keyed by the
person, never by client; it must not name a `clientId` (400: "A paired client sets the
person's current project for itself, so it names no clientId."), and its domain comes from
its own binding. A client bound to one project (its session has `projectId`) may set only
that project, with or without a Flow; any other project, or a clear, is refused with 403:
"This browser was connected for one project only, so it cannot switch to another. Switch
projects in the FluxIQ panel, or connect the browser again without choosing a project." IAM
decides each write on the project, or on the Flow when one is named, as before. Success
answers the caller's workspace presentation (`payload.automationStudio` holds
`activeProjectId`, `activeFlowId`, `updatedAt`, `contextCount` and readiness; a paired client
gets the restricted view with no host paths). `GET /api/client-gateway/snapshot` reads the
slot back as `webRuntime.automationStudio.activeProjectId / activeFlowId / activeProjectName`
for the panel and paired clients alike; a bound client's snapshot still shows only its bound
project. The panel restores the address's `?project=`, then Core's current project, then
its own last choice; it writes every switch to Core. After each committed write
`GET /api/panel/changes` sends a `context` event (`{ "version" }`, naming nothing) to
that person's own streams only, panel and paired client alike, so each reads
the snapshot again and follows the other's switch without a timer
(`apps/web/src/app/api/panel/changes/topics/context.ts`). The extension follows the project the person has
open in the web panel and names a project explicitly when the person picks one
in its panel. Core has no per-person project either: every project belongs to
a domain, and any person whose role holds an endpoint's permission reaches it.
So a token call may name any project in its bound domain, and reaches it
exactly as the approving person's own login would on that endpoint, with fewer
permissions. Nothing in a request makes a token speak for anyone
else: the actor comes from the session alone, an `authSessionId` the caller
names is removed, and a review may not name a `reviewerId`. A token's reach is
its approver's, in its bound domain, never another person's.

**One person, one set of projects (t915).** The web panel's pages name no
domain (no `?domainId=`), while a pairing binds the instance's domain
(`FluxIQ.activeDomainId`). Two rules make them one view:

- A signed-in person's Automation Studio call that names no domain works in
  the instance's (`server/program-route/person-domain-scope.ts`), so a project,
  category or recording the panel creates is the domain's, as one the extension
  creates is, and its Flows can use the domain's nodes. Other programs keep the
  URL's scope, since they key their own stores by it.
- On an instance that serves a domain, the project list and the domain gate
  treat "no domain" and that domain as one view
  (`framework/automation-service/service/projects/domain-match.ts`,
  `projectDomainMatches`): the instance's global projects, including every one
  the panel made before t915, are listed and reachable beside the domain's, and
  a route that names no domain reaches the domain's projects. A global project
  stays global (its Flows keep the global scope).

Before this, "no domain" was a partition of its own and each client saw only
what it had made. Another named domain stays its own surface, IAM still
decides each project per person, and a hosted tenant's projects live in its
own instance's store. On an instance that serves no domain nothing changed.

The allowlist lives in `packages/fluxiq/src/server/program-route/program-route.ts`, re-exported by `apps/web/src/lib/program-route.ts`, and four rules
bound it:

- A token call runs as the person who approved the pairing
  (`operatorUserId` on the ready session), with that person's role permissions
  narrowed to `programs.read`, `programs.write`, `runtime.control` and
  `flows.write`. `flows.write` is there only because
  `generate-recording-proposal` and `review-recording-flow-proposal` require it.
  A disabled or deleted person's clients reach nothing.
- It is gated to the domain its pairing bound. The trust record keeps the
  domain the client declared in `client.hello` (`metadata.domainId`) when the
  person approved it. A later connection that declares another domain is not
  resumed: it is audited as `session.domain_rejected` and gets
  `server.pairing_required`, the same path as an expired credential, so a
  person approves it again (which binds the new domain) or not. Trust minted
  before the domain was bound has no `domainId` and goes through the same new
  approval once. `authorizeToken` answers only a ready session whose declared
  domain is its trust's. On the program route, a URL that names another domain
  is refused with 403, and every Automation Studio token call reaches its
  project -- the body's `projectId`, or the session's current project when the
  body names none -- only when `assertProjectDomainAccess` finds that project
  in the bound domain. This holds on every allowlisted endpoint, run, pause,
  Flow and recording endpoints included, so no handler has to remember. A
  project in another domain, one that does not exist and a `projectId` that is
  not a string are all refused with 403 before any handler runs. A project
  refused for its domain answers `errorCode: "authorization.project_domain"`
  and a sentence a person can act on ("This browser was paired for web
  automation projects, and this project is not one. Open a web automation
  project in FluxIQ, then try again."), so a client can show why instead of
  treating it as a refused token (`apps/web/src/lib/paired-client-project-domain.ts`,
  shared by all three routes). The web panel's cookie calls are not gated:
  for a signed-in person the domain is only what the URL says.
- The route refuses any endpoint the registry classifies as other than `read`
  or `authoring`, so a mistaken allowlist entry still cannot reach a delete, a
  payment or a program-gated credential check. Deletes and money movement keep
  asking the person for their PIN in the web panel. Answering an ask is
  `authoring`: it is the person answering in their own thread, and it takes no
  PIN, signed in or paired: a press inside a Flow or a chat stands. The one
  exception is a `panel-command.` confirmation, a one-off command from chat
  whose capability endpoint checks the PIN itself and which `answer-ask` checks
  before settling it; a paired client never runs those.
- No auth session is injected into a token call's payload, and one the caller
  names is removed, so a PIN check a handler runs fails closed.

A token call's request is also narrowed (`narrowPairedClientRequest`), and a
refusal is 403 with a sentence naming the field, never its value:

- `generate-recording-proposal` may not be `llm_assisted` and may not carry
  `instructions` or `constraints`.
- `review-recording-flow-proposal` may only approve, and may not carry
  `policyOverride`, `reviewerId` or `destination`.

And a token call's answer is projected (`projectPairedClientResponse`): Secret
Keys' `snapshot` answers kind/provider/enabled, safe availability and ownership
metadata, with no unlock ticket or key
name, id, description, metadata or value.

The person's own model key is written in the panel (t1095; a token could from
t928 to t1095): Secret Keys' `save-model-key` (`{ provider: "anthropic" |
"deepseek", value, name? }`), `replace-model-key` (`{ value }`) and
`remove-model-key` (`{}`). They are `authoring`: they ask for no password, PIN,
authenticator code or confirmation, and each is decided on the caller's own
user (`endpointResource.selfUser()`), never the workspace or a key the body
names, so IAM alone decides. A token is refused all three at the route, and no
paired actor carries `secrets.manage` (`PAIRED_CLIENT_ENDPOINT_PERMISSIONS`
names none); under `service`, `FluxIQBrowserSession` no longer allows them
either, while it keeps model access (`secrets:Snapshot`, `secrets:UseKey`), so a
connected client still reads readiness and its person's key is still used for
its calls. Each write runs the free provider check BEFORE the value
is stored (t950; so do the panel's `create-key` and `rotate-key`). A key the
provider refuses, or whose account has no credit, is never stored. The answer is
a refusal whose code is that outcome (`provider_refused` or `no_credit`), the
person's previous key and value stay in use, and Activity records a failed write
of that kind. A provider out of reach (`provider_unreachable`) does not block the
save: the key is stored and reads that outcome. A stored key's change reaches
every client through `server.model_access_changed` and the panel's
`model-access` change event.

`remove-recording-entry` (`runtime.control`, `authoring`) takes
`{ projectId, recordingId, eventId }` and removes every entry of a recording
that is still open whose `metadata.eventId` is `eventId` -- the id the IO
recorder copies from the gateway envelope -- answering
`{ removedCount, recording }` with the recording as a summary. A finalized
recording refuses it. Entries appended as domain events carry the event id as
their entry id and correlation id instead, so they are not matched. Run
summaries (`list-flow-runs`) carry `durableBehaviorChanged`, computed by the
same helper as `run-runtime-session`'s answer (`runtime/adaptation/durable-behavior/`). It
is true for a runtime patch the run applied automatically, and for a
re-author the run kept after its judged whole run.

Every other program endpoint refuses the token with 403 before the token is
looked up. A valid login cookie always takes precedence over a bearer header.
The token is never logged or echoed, and the actor's session ID names the
gateway session (`client-gateway:<sessionId>`), never the token.

### The chat runs capabilities in Core (conversation commands)

`append-turn` with `capabilities` reads the person's message and writes Core's
answer into the thread. When the decision is to run one of the capabilities
Core itself executes, the handler also runs it, for whichever client sent the
message (`runtime/conversations/commands/`). This is how the extension's chat
builds and runs automations. It is also how the web panel's chat now runs the
same capabilities. The ids are:

Since t1114 the work commands (`flow.createHere`, `flow.explore`, `flow.improve`, `run.execute`) start a
FluxNode run in process (`runtime/conversations/fluxnodes/`) and answer the turn with its `run`; the
endpoints the table below names for building and running (`generate-flow-bootstrap-adaptation`,
`run-runtime-session`) no longer exist. The table is kept as history of what each command did.

| Id | What Core does |
| --- | --- |
| `flow.createHere` | `create-flow`, `save-flow-generation-instruction`, then `generate-flow-bootstrap-adaptation` (evidence-guided, `startLocation` = the page on screen), then `review-flow-adaptation` `approve` and `apply`. The new Flow is blank, so applying replaces nothing. |
| `flow.describe` | `save-flow-generation-instruction` |
| `flow.explore` | Saves an instruction if one is given, then builds. It applies only a create build onto a blank Flow. |
| `flow.improve` | `save-flow-instruction`, then an `extend` build, then a confirm ask (`conversation-command.<uuid>`, attachment `conversation-command`) asking to apply it. A grant on `answer-ask` applies the change (`adaptation.apply`). A deny rejects it (`adaptation.reject`), because a change left waiting would refuse the Flow's next build with `flow_bootstrap.pending_adaptation_exists`. |
| `run.execute` | `run-runtime-session` |
| `ask.answer` | Answers the thread's pending ask from the person's words (grant, deny, choice or text) through `answer-ask`. |

- **Descriptors.** For these ids, Core's descriptor replaces whatever the client
  sent, so a client may send ids only. The extension does.
- **A described job is a build** (2026-10-01, downstream t227). A person on a
  site who types what they want done -- "Find every pair of wireless earbuds
  under $50 ..." -- has asked for an automation without saying "automate".
  Three rules make that message start `flow.createHere`:
  - The model is told so, when a page is open and the capability is offered
    (`runtime/conversations/instructions/prompt.ts`).
  - A required `instruction` that nothing supplied is the message itself
    (`runtime/conversations/instructions/invocation.ts`), unless the message is only the
    capability's own name or phrases ("automate this page"), which is still
    asked about.
  - Read without the model -- none is connected, or it did not answer within
    the 24 s reading deadline -- a message that matches no capability, with a
    page open, and that is a job (at least 6 words, filler left out, not a
    question) is built from that page (`runtime/conversations/instructions/fallback.ts`). The thread
    still says it was read without the model.

  The first chat-driven live Lab run (`run-muq2dlhq-96bffb09`) showed the gap:
  its typed task was answered "I could not tell what you wanted done" while
  the model was slow, and nothing was built.
- **Reading the message has a deadline that holds whatever the model does**
  (`runtime/conversations/instructions/interpret.ts`, t613). The model is asked at most three
  times, each attempt for at most 15 s and all of them within 24 s; then Core
  reads the words itself and the thread says the model "did not answer in
  time". Each attempt ends on Core's own timer, which also aborts the
  attempt's signal: in A8 wave 4 a DeepSeek attempt whose signal had fired
  kept reading a reply that never finished, and the turn waited past the
  Lab's 60 s. The DeepSeek chat call (`runtime/llm/deepseek/panel-command.ts`)
  ends its send and its body read with that signal too, so its step is
  recorded as `llm.provider_timeout` when it ends. The extension waits 40 s
  for `append-turn`, which covers the reading and the writes after it.
- **Calls are made in process.** The command calls the registry with the
  request's own actor and scope, so each endpoint's permission and handler
  checks apply as they would to the same call from a control. It reaches only
  endpoints classified `read` or `authoring`: deletes and payments keep their
  PIN. A token still cannot call a build endpoint directly, because the HTTP
  allowlist above is unchanged. Only Core's own command, building its own
  payload, reaches one.
- **Long commands run in the background.** These are create-here, explore,
  improve and run. The answer carries
  `response.execution = { capabilityId, status: "started", summary }` at once.
  The result arrives later as an automation turn with attachment
  `panel-capability-result` (ref = the capability id).
  - A failed result says why it stopped and which steps had already landed.
  - While the command runs, an ambient conversation context
    (`runtime/conversations/context/`) makes any ask the build or run raises
    land in the chat thread instead of the Flow's own. It also stamps the
    thread's id on activity events, so the chat refreshes.
  - A quick command answers `done` or `failed` in the same response.
  - `execution` is null when Core does not execute the chosen id; the client
    then runs it itself, as the web panel still does for its other capabilities.
- **The page is the start.** `onScreen.pageUrl` (http or https, at most 2048
  characters, no whitespace or control characters) becomes the build's
  `startLocation`. The chat model is shown only its origin and path.
- **An attached recording is supporting evidence.** On `append-turn`,
  `onScreen.recordingId` means the recording the person attached to this
  message. `flow.createHere` takes it from `onScreen` only (never from a
  model-written argument), refuses before creating a Flow when it is not in
  the project, not finished or not described, and otherwise links it to the
  Flow's saved instruction (`linkedRecordingIds`), where a build sends it as
  untrusted `supplementaryRecordings` and the written message stays the task.
- **The first reply says what will happen, in plain words** (UI D9, live run
  `run-musp8nz1-dbd3905a`, which read `Doing "Create an automation here".`).
  A command Core runs gives its own first reply (`announce` on
  `AutomationStudioConversationCommand`, written by `runtime/conversations/instructions/respond.ts`):
  create-here "I'll make you a new automation for this, working out its steps
  by trying them on <place>. I'll say here when it is ready.", and explore,
  improve and run likewise. A capability the client runs reads `On it:
  <title>`. The thread never shows a command's title or an address: a page is
  named by its site's name, lower case without `www.`, a page served from this
  machine or an IP address is "the page you had open", and no page is "the
  website" (`runtime/conversations/site-name.ts`). The success lines say what is so --
  `Your automation "<name>" is ready: I tried its steps on <place> and put the
  ones that worked into it.` -- and never `Say "run it"`, since a run may
  already be under way when they are read.
- **A Flow's thread means that Flow.** With no `onScreen.flowId`, a thread whose
  subject is a Flow supplies it. So "run it" in an automation's own chat runs
  that automation.
- **"Run it" is the Automations Run** (`runtime/conversations/commands/run-flow.ts`).
  It asks for `runIntent: "explore_and_adapt"`, so a broken step can be
  repaired. The command retains the authenticated caller and paired permissions.
  Every chat, paired or not, asks for `resultCheckCallerPays: "repair_checks"` itself. The endpoint
  accepts that one value and refuses any other. The person's key pays only for
  the result checks that judge a repair, as with the extension's Run button
  (MVP item 23), so a run whose steps all succeed makes no model call on it. A
  run that ended without failing first says, in plain words, what ran and how
  far it got. It names the Flow, read with `get-flow`, or says "The Flow" when
  the name cannot be read, and never shows a run id, a status word or the
  trace's message. It then says what it learned, from Core's
  closed change kinds only (`get-flow-adaptation`: `patch[].kind`, then
  `appliedTo[].kind`), never a diagnosis, page text or selector, and whether
  the next run starts with it or it waits for review. A re-authored Flow is
  said apart, from the endpoint's closed `reauthored` (`applied` once a whole
  re-run with it was judged to answer, `not_applied` otherwise), since a
  re-author is no Flow adaptation.
- **A paired client spends its person's key within current authority.** A
  `client-gateway:` caller resolves to that actual ready trusted client. Approval
  is sufficient: no second password, default key lock, unlock ticket or panel
  session fallback. Configured keys remain usable after ordinary panel logout,
  reconnect and restart, including keys configured after approval. Missing model
  configuration and unavailable legacy ciphertext have distinct setup/recovery
  messages. Explicit client revocation and current account/IAM checks still deny
  use. `client.forget_pairing` ends the browser's trust when the person presses
  Forget. See [Model keys](../platform.md#model-keys) for durable protection and
  per-use authority.

## Per-step activity and resolved asks

Core emits each explained model decision as a `thought` with its human action
and screened reason in `detail.text`; repairs and result checks have their own
activity messages (`runtime/automation-activity/observer.ts`, `runtime/activity/text/reason-text.ts`).
The model's required one-sentence `summary` is held beside the decision, not
inside its trace or the next model context. Activity can carry these screened
words about the page; retained diagnostic traces remain content-free.

Both chats render each explained decision as its own assistant message, with
the resulting action cards under it. They share the browser-safe `fluxiq/ui`
activity-action map: `ActivityActionKind`, `ACTIVITY_ACTION_ICONS`,
`ACTIVITY_ACTION_NAMES`, `activityActionOf` and `activityActionKey`. Cards cover
click, type, navigate, read, look, wait, person_check, permission, draft, test,
repair and other; the extension draws shared lucide paths and the Core panel
uses lucide-react with the same kind/icon mapping. Internal bookkeeping reads
stay out of the chat. The extension has Chat and Automations tabs, Settings and
Open FluxIQ; the old Simple/Advanced split is removed.

The live status line has one source too (t728): `fluxiq/ui`'s activity status
(`packages/fluxiq/src/ui/activity-status/`), pure modules with no browser or
Node API, used by the extension's background and by `apps/web` alike.

- **Headline**: `activityHeadline(kind, outcome, { stopped, repairing, testing,
  waitingOn })` names the unit of work and changes only when the work changes,
  settles or needs the person ("Testing your Flow" during candidate trials; "Waiting
  for you: answer in the FluxIQ panel"; "Waiting for you: finish the check on
  the page"; "Build failed" for a build that fails while repairing, where a
  run's failed repair is "Couldn't fix your Flow").
- **Pacer**: `ActivityPacer` turns Core's raw activity events, each taken once,
  into an `ActivityDisplay`. The detail changes at most once per
  `ACTIVITY_DETAIL_INTERVAL_MS` (1,600 ms), showing only the newest at the end
  of the period. Ordinary headline changes also wait until the current
  headline has shown for 3,200 ms; a new unit, settlement or a person wait
  can show at once. Agent-local test, repair, preparation and count state
  prevents one builder's rows from ending another's stage, and focus stays
  with an active agent for four seconds before switching. Entry preparation
  reads "Getting the page ready"; reset work reads "Putting the site back".
  It holds the last meaningful line through "Deciding
  the next step", never shows a model thought, gives a paused run no detail,
  does not echo the person's answer, cuts the detail at a word within 160
  characters (`cutAtWord`), does not reopen a settled unit for late rows, and
  applies the supervisor-ending detail.
- **Live status**: every display carries `status: { kind, text, sinceMs, seconds? } | null`
  (`ActivityDisplay`, optional so an older producer still compiles), set from
  every event, model thoughts included. The event's own `status` gives the kind
  and its sentence (`activityStatusWords`, `status/words.ts`: "Thinking about
  the next step", "Waiting for the page to finish loading", "Trying again: the
  page changed before the press"); with none, a `waiting_permission` phase or a
  waiting outcome is `person` in the host's words, and anything else is `acting`
  with the display's detail. `sinceMs` is the pacer clock when that kind and
  text began and is kept while they continue; the status follows the detail's
  1.6 s pace except `person`, which shows at once; it is null once the work
  settles. The work header reads it as "Step N of M · <text>…" for a wait and
  "<text> · 4s" for an act, adds the time once the status has lasted 2 s ("… 3s
  of 10s" when Core knew the length), ticks with its one-second clock, and
  hides the ticking time from screen readers. Without a `status` the header
  falls back to the detail line.
- **Wording**: `activityWording` gives the detail's words (a step that finished
  well drops "— done"), with `isInternalStep`, `isModelThought`,
  `isHeadlineEcho`, `stepRecovery`, `stepSkip`, `notTriedOutcome`,
  `declinedSubmission` and `endingKindOf` reading the event.
- **Units**: `UnitSituation`, `RunRetry`, `CandidateTrial` and
  `SupervisorEnding` track one unit of work; `FanOutGate` limits sends to one per
  `ACTIVITY_FAN_OUT_INTERVAL_MS` (250 ms); `activityAgent` and `projectCard`
  read a project build's authors and cards.
- **History**: `UnitHistory` keeps every event of the work each thread shows, for
  the chat's step messages; no count trims it. A unit owns its story: once the
  unit has sent its final event Core's conversation holds it, and its story is
  released when newer work begins in a thread where no work goes on. A thread is
  a conversation, or for work that speaks through none its automation, else its
  project. Every kept event has a number never used again, so a holder tells
  others only what came after the last it told (`after`).
- **Clock**: `systemActivityClock` (`ActivityClock`, `ActivityTimer`); tests
  pass a fake.

Activity wording uses readable control names and kind nouns for generated or
class-like names. Undo calls identify that they put the site back, and checked
false is an untick. Project cards hide Core's routing piece and call the others
pieces or parts. A successful empty read stays successful and says "No matching
rows"; the UI never invents a domain failure from an empty answer. The
`personFacingTextFaults` guard checks emitted activity and rendered chat/overlay
text for internal terms, code identifiers, generated names and repeated phrases.

A project build's ending row owns its reason, observed test record and remaining
site changes. A result marker prevents the subsequent conversation response from
repeating that account; it says what was kept and how to continue. Earlier whole
runs remain in the record when the latest version has no whole test. A draft
ended unfinished cannot promote merely because an earlier test passed.

`fluxiq/ui` re-exports `ClientGatewayActivity` and `ClientGatewayActivityPhase`,
so neither consumer needs a contracts dependency for them. The extension keeps
only its transport: the relay, overlay, send-start/send-answer and its message
constants. `apps/web`'s live line (`conversation/activity/paced-status.ts`,
`ConversationPacedStatus`) is a thin adapter over the shared pacer that ignores
an event no newer than the last it took (each poll hands the current event
again) and maps `ActivityDisplay` to its own display, keeping `paused` as an
outcome; its own headline, pacer and wording modules are gone. Its chat step
titles (`apps/web/src/features/automation-studio/conversation/activity/steps/words.ts`) are still its own, as the extension's
are.

A decision Core declined before doing it is a card under that decision, never
prose appended to the model's sentence (t193 round 1003). `activityActionRefusal`
reads the loop's refusal codes (`llm_evidence_loop.repeat_refused`,
`.draft_amendments_refused`, `.draft_amendment_undone`) into
`ActivityAction.refused: { all, because }`: `because` is at most two reasons in
Core's words (`ACTIVITY_ACTION_REFUSAL_WORDS`), never a code. A refused action
is `failed` when nothing of it was done and `done` when part of an edit landed
(the record's `Applied: <n>`). An edit to the draft gets a card whether it
landed or not ("Editing the Flow -- done / partly done / not done",
`runtime/automation-activity/wording/draft-edit-card.ts`; the kind is named "Edit the
Flow"), and a call refused as a repeat gets its own card once the loop answers
it (`runtime/automation-activity/decision-answer/refused-call.ts`). The model's sentence is
only the decision's reason, said as what was tried. Inside a build, a split
judge's card closes with the build's sentence ("the build cannot finish on this
test") rather than the run's ("the run is not marked as failed for it",
`runtime/result-verification/unsettled/unsettled-words.ts`, `check-activity.ts`).

The other rows a build or run ends a step with are said in Core's words too.
A completion the check passed but the build's test refused is "The proposed
Flow was sent back to be fixed" with why and how many steps need fixing
(`runtime/automation-activity/wording/completion-refusal.ts`, through the completion
attempt's `testRefused`). A reply the loop could not use is "Deciding the next
step -- didn't work", with no reason and no edit card
(`runtime/automation-activity/decision-answer/draft-edit.ts`). A decision's reason is
screened before it is shown (`runtime/activity/text/reason-text.ts`): a sentence naming an
act id or the draft's mechanics is dropped, handles and node ids are hidden, and
a reason made only of codes shows nothing. A test step that did not do the same again says why by its replay code
(`activityActionFailureReason` in `fluxiq/ui`: "it did nothing this time, where
it did something before", "the page wasn't in the same state when the test got
there"). The result check's card opens with the rows that came back ("3 rows
came back."), shows the check's reading only where it names nothing internal,
and never shows its advice (`runtime/result-verification/check-words.ts`). A
run failed by its result check ends "Run failed: <what came back, why that
failed it, and how the repair ended>", read from the run's own record
(`runtime/automation-activity/wording/run-ending.ts`).

A step a list loop's pass runs carries that pass's row in `step.row`, as a
person reads it ("Jonas Weber", `runtime/automation-activity/loop/row.ts`), cut to the
title's bound, so its card can say "Confirm · Jonas Weber" (t378). The field is
optional: steps outside a list loop, and the recovering and settled rows, do
not carry it, and a client that does not know it reads the step without it.

A `step` row may carry `detail.recovery`, the recovery it reports (state-aware
recovery, C11), so a client draws its card from closed fields rather than by
parsing Core's label: `kind` (`handler`, `entry`, `route`, `alternative` or
`interference`),
`subject`, the plain words the card shows (an authored label or Core's own
words, never page data, cut to the title's bound), `outcome` (`succeeded`,
`failed` or `refused`), `event` (the C3 boundary, on a `handler` recovery only)
and `targetId` (the checkpoint, entry, node or Subflow it led to). Core's
emitter is `emitAutomationStudioActivityStepRecovery`
(`runtime/automation-activity/step/recovery.ts`): the row is titled with the subject,
`ref` is the recovered node, the live line reads "Recovered: ...", "Recovery
did not work: ..." or "Recovery not tried: ...", and it opens no step of its
own. The hub keeps `recovery` only on a `step` row and only in the contract's
shape (`runtime/activity/bounded.ts`). The field is optional and additive, so
the protocol version is unchanged; a client that does not know it reads the
row as a plain step.

An `interference` recovery says the client closed layers the page put over
itself while a step's output ran: an overlay (a consent wall, say), a rate-limit
notice, a notice, an assistant, or a layer no classifier named (`other`). Core
says one row per
node attempt that closed any, from the attempt's `clearedLayers`
(`runtime/automation-activity/step/interference.ts`), with `outcome: "succeeded"` and no
`event` or `targetId`. Its `subject` is Core's own words by layer kind ("Closed
a notice the page put in the way"), or "Closed N notices the page put in the
way" for several; it never
carries the dismiss control's words or any other page text, which stay on the
attempt trace. The kind is additive like the field: a client that does not
know it reads the row as a plain step. The `clear_interference` rung (a press of
an attempt's reported `obstruction`) says the same kind of row about the failed
step, with `outcome: "failed"` and "Tried to close ..." wording when the press
did not work; when the rung retries the step, no failed card is shown first.

Two activity fields say how a unit of work stopped or holds (t376):

- `stopped: true` is set only on the final event of work a person or caller
  cancelled: a run whose session settled `cancelled` (Stop, Stop on a held
  run, or a hold past its 15-minute limit, `runtime/automation-activity/run.ts`) and a
  build that ended in its cancellation's `AbortError`
  (`runtime/automation-activity/build.ts`). It comes from the cancellation itself, never
  from the label, so a client says "Run stopped" or "Build stopped" by
  reading the field. A build that ran out of budget is not `stopped`, though
  its own words say "Build stopped: ...".
- Phase `paused` is a run held at a step boundary by run control
  (`framework/automation-service/run-control/`). When the run holds, Core sends one event with
  `phase: "paused"`, `label` "Paused: you have the page" for a takeover
  (`takeControl: true`) or "Paused" for a plain pause, and `step` naming the
  node the run executes first when it goes on (absent for a Merge, which has no
  number). When it is let go to continue, Core sends one `running` event,
  "Continuing from step N" ("Continuing the run" without a number). Neither
  carries a `detail` row, and nothing is sent while the hold lasts. A held run
  that is stopped sends no "continuing": it ends through the ordinary
  cancelled ending, with `stopped`. The executor emits both inside the run's
  own activity scope (`runtime/automation-activity/hold.ts`, from the checkpoint in
  `framework/automation-service/executor/graph-run.ts`).

A wait opens an ask activity row and settles through another ask row with the
same `ref` and `detail.resolution`. The closed resolutions are:

| Resolution | Meaning | Card outcome |
| --- | --- | --- |
| `waited_out` | A check cleared itself; `clearedWait` carries its elapsed time | done |
| `answered` | The person continued after the check | done |
| `allowed` | Permission was granted | done |
| `declined` | The person declined or stopped | failed |
| `timed_out` | The answer window expired | failed |
| `cancelled` | Work ended before an answer | failed |

`activityActionKey` keys a card by ask reference, so settlement updates the
same card in place. A check's intervention-tool event and its ask share one
card. Both surfaces wait for Core's explicit resolution: later work, a final
message or a failed unit cannot imply that the ask succeeded. An unresolved
card keeps its waiting state. A cancelled parked runtime session explicitly
settles its ask; expiry/removal and cleared-wait propagation gaps are separate
pending work outside this baseline.

A project build has several agents (the project supervisor, subflow builders,
repair agents, the validator; `docs/working/automation-project-agents-plan.md`),
and two optional, additive fields say which one did what (t539):

- `agent: { role, briefId?, subflowName? }` on any event names the agent it
  comes from. Work runs as one agent inside
  `withAutomationStudioProjectAgent(agent, fn)` (`runtime/project-agents/attribution/`),
  which sets the activity agent frame (`runtime/activity/agent.ts`, an
  AsyncLocalStorage of its own, not a field on the unit-of-work frame a run's
  bind mutates) and the step log's `role` and `briefId` together, since
  `runtime/llm/` imports nothing from `runtime/activity/`. The one publish path
  (`runtime/activity/emit.ts`) stamps it, so no emission site changes; the
  innermost frame wins, two agents under `Promise.all` keep their own, and an
  event outside every frame carries no `agent`, exactly as a one-agent build
  always has. The hub keeps it only in the contract's shape
  (`runtime/activity/bounded.ts`): an unknown role drops the field, a `briefId`
  that is not id-shaped or looks like a digest is left out, and `subflowName`
  is cut to 160 characters.
- `detail.project` on a `note` row is a card of the supervisor's work: `plan`
  (the task's parts in the person's own words, each subflow with its one-line
  purpose and parts, the starting cases, the budget split and the reserve),
  `brief` ("Building <subflow>: <purpose>", or Surveying, Repairing, with the
  brief id as the row's `ref`, and `after`: the plan's names of the subflows
  it starts after, empty for none, so a client says "<subflow> waits for
  <predecessor>" while a predecessor dispatched beside it is still out; t649),
  `return` (outcome, reason, spend, calls and a count of trials; the reason is
  said for the person by `runtime/automation-activity/project/return-words.ts`, never the
  dispatcher's codes, calls, subflow keys or brief ids, which the supervisor
  still reads in the build record) and `receipt` (a subflow or whole-Flow trial
  and its verdict). The emitters (`runtime/automation-activity/project/`) build each from the
  project-agent contracts and never put a digest in a title, a ref or a card;
  the hub rebuilds a card field by field (`runtime/activity/project-card-bounds.ts`),
  cutting strings to 160 characters (a return's `reason` to 240) and lists to
  20 entries, keeps it only on a `note` row, and drops one whose kind or closed
  fields are outside the contract, leaving a plain note.

Core's own web panel ignores both: its reader drops unknown top-level fields
and treats every `note` row as internal, which is why the cards ride on
`note`. The step log writes `role` and `briefId` in every step's `meta.json`
(`null` outside every agent), and `index.md` gains `Role` and `Brief` columns
after `Kind` once any agent has written a step to the directory; a directory
no agent wrote to keeps its table exactly as before.

Starting and stopping a recording are ordinary authoring calls and ask for no
PIN. Executing an action in a client is destructive, so it is confirmed by a
press grant: one use, 60 seconds, bound to the session, the person, the
endpoint and the exact payload, minted only by the person's own press (a
person who turned a PIN on still gives it). Client-initiated pairing requests
can create pending display references because the client still cannot pair
until a signed-in web-panel user approves the request.

The `Connected Clients` inner-window view below belonged to the retired Studio workspace; in the new panel, connected clients show on Home and will move to Security. It listed paired
sessions, starts/stops recordings, queues snapshots, and sends test actions
using client-declared action capabilities. Pairing itself is globalized at the
web-panel shell through `/api/client-gateway/snapshot`, read when the gateway
signals a change (below), so a request can pop up from any signed-in page or
program instead of requiring Automation Studio to be open. Closing or dismissing the pairing modal calls
`/api/client-gateway/dismiss-pairing` and removes the pending challenge from
the gateway, so dismissed requests do not reappear after a browser refresh.
Approving the modal calls `/api/client-gateway/approve-pairing`; the client
then receives `server.session_ready` with its client credential. Raw
credentials are never included in session snapshots. The Client Gateway view
lists safe trust metadata and lets a signed-in operator revoke access (an authoring call; no PIN). The revoked client is told at once and does not ask to pair again by itself (see "Revocation, refused credentials and relaunch"). The Connected Clients view also exposes Approve and Reject beside every pending reference, using the same global endpoints as the shell modal. The view reads only while it is active, when it becomes active and on each gateway change signal, and rejects stale responses; it reads on no timer. No command asks for a PIN by default: action testing asks for one press to confirm, and only a person who turned a PIN on is asked for it.

Extension/client connection flow:

1. Start the web app with `pnpm --filter @fluxiq/web dev`.
2. Sign in to the FluxIQ web panel.
3. Click connect in the extension and connect it to `FLUXIQ_PUBLIC_CLIENT_WS_URL` or the default
   `ws://127.0.0.1:4777/client`.
4. The extension sends `client.hello` with the client type, name, capabilities,
   and any saved trusted-client credential.
5. If FluxIQ replies with `server.pairing_required`, the global web-panel shell
   shows a modal with Confirm and Decline controls. The modal displays the same
   reference code sent to the client so the user can verify the right client is
   being approved. Each code lives `pairingTtlMs` (5 minutes by default). A code
   that lapses while its client still waits on the same socket is renewed there
   (t1095): the gateway mints a fresh code and sends `server.pairing_required`
   again, with no `credential`, so the message may arrive more than once on one
   socket and the client shows the newest code. The modal treats a renewed code
   from the same client (`requestedBySessionId`) as the same request and updates
   it in place, silently; it does not drop a request on its own clock, since the
   gateway renews or drops it. Closing the modal (X or Escape) answers nothing:
   the request waits in a non-modal "<client> wants to connect · Review" bar
   until it is confirmed, declined or ends, and Review reopens it. Decline is
   the only refusal.
6. If the user approves, FluxIQ pairs the waiting socket directly.
7. Replace the saved token with every token returned by
   `server.session_ready`; reconnect consumes and rotates it. The persisted
   trust record is bound to the approving operator, the stable `clientId` and
   the domain declared at approval, so a reconnect must declare the same
   domain, while each socket connection receives a new session ID.
8. Stream `client.state_update`, `client.snapshot`,
   `client.recording_event`, `client.action_result`, and `client.error` as
   appropriate. Execute incoming `server.execute_action`,
   `server.start_recording`, `server.stop_recording`, and
   `server.capture_snapshot` commands according to the declared client
   capabilities.

For framework-side smoke testing without the real extension, run:

```bash
pnpm --filter @fluxiq/web mock:client
```

The mock client will print the reference code it receives and then wait for
approval from the web panel.

## Revocation, refused credentials and relaunch

A client's saved credential has three ways to end, and the gateway says which,
so a client never raises a pairing request a person did not ask for (t929).

- **Revoked.** `revokeTrustedClient(trustedClientId, reason, revokedFor)`
  (`service/access.ts`) ends the trust and records `revokedFor` on it
  (`ClientGatewayTrustedClient.revokedFor`, a `ClientGatewayRevocationReason`).
  It is what the client is told.
  - Each live socket of that trust is sent `server.revoked { reason, message }`,
    then `server.disconnect`, then closed. The `server.disconnect` is for a
    client that predates `server.revoked`: without it, such a client sees only
    the close and reconnects about once a second, because a socket that opens
    resets its backoff.
  - A later `client.hello` carrying the revoked credential gets the same two
    messages and the close, from `handleHello` (`service/lifecycle.ts`,
    `credentialEnding` in `service/revocation/`). It is audited as
    `session.credential_revoked`, and no pairing is offered. That covers a
    browser that was offline when it was revoked, and a revoke that lands while
    a reconnect is in flight. The client pairs again only when its person asks.
  - When the caller gives no `revokedFor`, it follows the reason text
    (`service/revocation/revoked-for.ts`): one of the protocol's reasons passes
    through, and anything else is `revoked_by_user`. Silence is explicit: a
    revocation the client is not told about passes `revokedFor: null`. Those
    revocations are the person's own Forget (`client.forget_pairing`, and
    `forgetByCredential`), the hosted credential teardown, re-approval of the
    same client, credential-delivery cleanup, and managed hosts (the engine
    enrols them again). The live socket of such a trust gets only
    `server.disconnect`, and a later hello with its credential pairs again.
- **Reused.** A credential older than the one before (see "Reuse is detected"
  in `trusted-clients.ts`) revokes its trust with `revokedFor:
  "credential_reused"`. The live holder is told so. The hello that presented
  it is offered pairing (`credential: "refused"`), because it may be the real
  client returning, and a person decides.
- **Expired or refused.** The client is still asked to pair, and
  `server.pairing_required` says why: `credential: "expired"` for this client's
  own credential whose life ran out, and `credential: "refused"` for one the
  gateway does not accept (unknown, another client's, another domain, or a
  trust that ended without the client being told). A hello with no credential
  gets no `credential` field. The `reason` sentence says the same in words.

A relaunched client resumes: its saved credential is current (or the one
before, within the lost-reply window), so `resumeTrustedSession` rotates it and
answers `server.session_ready`. It is audited as `session.reconnected`, and no
pairing is created. Verified live with a headed browser relaunched on the same
profile (t929).

**Protocol version.** `server.revoked` and `pairing_required.credential` are
gateway 0.2 vocabulary (`CLIENT_GATEWAY_PROTOCOL_VERSIONS`), additive over 0.1
within the same major version: a 0.1 peer ignores both. The stamped
`CLIENT_GATEWAY_PROTOCOL_VERSION` stays `0.1`. It is also the version every
recorded trace is read under: offline trials refuse a trace recorded under any
other value (`framework/automation-service/service/offline-trial/reader-contracts.ts`),
so raising it would refuse every recording made so far. Raising it first needs
that reader to accept any minor version of the same major. Old clients need no
capability check, because the trailing `server.disconnect` keeps them from
looping.

## How the panel hears pairing and client changes

The panel learns of pairing and client changes by push and reads the snapshot
only when something changed; nothing in it reads the snapshot on a timer (t916).
Since t920 the push is one topic of the panel's single change stream, which
also tells the chat when a thread or a project's live activity changed
([workspace architecture](./workspace.md#how-the-chat-hears-a-turn)).

- **Core.** `ClientGatewayService.changes` (`service/change-feed/`) signals a
  change as `{ kind, version }`: `pairing.requested`, `pairing.expired`,
  `pairing.withdrawn`, `pairing.approved`, `pairing.denied`, `pairing.refused`,
  `client.paired`, `client.revoked`, `client.connected`,
  `client.disconnected`. It hears the audit's security events (approval,
  dismissal, withdrawal, refusal, revocation, trust given without pairing), the
  event bus (a session ready or ended), and the pairing registry, which signals
  a challenge created and challenges lapsing. The registry waits for the
  earliest waiting challenge's expiry, so a lapse is signalled when it happens,
  not when something next reads. It then hands the lapsed challenges to the
  lifecycle (`renewLapsedPairings`, t1095), which gives each session still
  connected, still `pairing_required` and still holding the lapsed code a fresh
  code on its socket (`server.pairing_required` again) and audits
  `pairing.renewed` (`pairing.renewal_failed` when the send fails); over the
  pending caps it is refused and closed as a new hello would be. A declined,
  paired or disconnected session is not renewed. The renewal runs in the turn
  of the lapse, so a reader hears the lapse and the new request as one change.
  Changes in one synchronous turn are one signal
  (an approval readies its session in the same turn), and a session under a
  channel scope is never signalled. `version` counts signals since the gateway
  started.
- **Route.** `GET /api/panel/changes` (`apps/web/src/app/api/panel/changes/`)
  streams Server-Sent Events, on Node, dynamic,
  `cache-control: private, no-store, no-transform` and `x-accel-buffering: no`,
  with a comment line after 25 s of silence. Its gateway topic sends
  `event: gateway`, `data: {"version"}`. The opening comment waits until the
  gateway topic has read its first view (`PanelChangeSink.opensAfter`, t1095),
  so the browser's read on opening is never older than the view later changes
  are compared with; a change found meanwhile follows the opening. The topic is included only for a
  caller the snapshot route would serve (`gateway:Snapshot`, panel and
  paired-client callers, decided when the stream opens), and that decision is
  taken again before every look at the caller's view, so a caller who lost it
  hears nothing more: the stream fails and the browser reopens it without the
  topic. The stream as a whole is decided by its own IAM row and re-checked
  around every chunk by `withWorkspaceRouteStream` (see the workspace
  architecture). A paired client is served this topic alone.
- **Only the caller's own changes.** The gateway signal is workspace-wide, but
  an event goes to a caller only when that caller's own view changed. Both the
  snapshot route and the stream resolve the view with `callerGatewayView`
  (`api/client-gateway/snapshot/caller-view.ts`: the caller, its visible
  project, then `callerGatewaySnapshot`'s filtering), so what a caller may read
  and what it is told changed come from one place. The stream fingerprints that
  view when it opens, recomputes it on each gateway signal, and sends an event
  only when the fingerprint differs. A service-profile panel user or a paired
  browser, whose view holds only its own sessions and trusted clients and no
  pending pairings, hears nothing when someone else's client pairs, connects or
  is revoked, or when a pairing is requested; a local or self-hosted panel
  user's view is the whole snapshot, so pairing requests and approvals reach
  them. `version` is a per-stream sequence that starts at 1 and counts the
  events this stream sent; it is neither the gateway's version nor a kind, so
  it cannot show how much happened to anyone else. Changes found while the
  reader is not waiting are sent as one event. An event never carries a pairing
  code, a credential or a client or session identity: the browser reads the
  snapshot.
- **Browser.** `features/panel-changes/` holds the page's one `EventSource`
  (`sharedPanelChanges()`), shared by every reader on the page.
  `features/client-gateway-changes/` is the gateway's reader on it, shared by
  the global pairing prompt, Settings > Connect and the Studio clients view. It
  reads the snapshot each time the stream opens or re-opens (so a change made
  while it was down is not missed) and once per `gateway` event, never
  overlapping reads and never losing one.
  While the stream is down readers show that (`reconnecting`, or `closed` when
  the browser gave up) instead of reading on an interval; a closed stream opens
  again when the tab is shown, the network returns, the person signs in again
  in place (Restore session dispatches `SESSION_RESTORED_EVENT`,
  `features/panel-changes/session-restored-event.ts`, t1095), or a reader
  refreshes. The global pairing prompt shows a non-modal "Not live" bar
  whenever the stream is closed, even with no request on screen; its button
  is Reconnect (`refresh`), or Sign in again when the snapshot read was
  refused. The pairing countdown's one-second tick is local and reads nothing.

## How a paired client hears its chats change

A paired client's chat learns that a thread changed by push, so it no longer
re-reads its threads every few seconds (t921). The panel's own chat hears the
same writes through the panel change stream; a paired client hears them on its
gateway socket as `server.conversation_changed`
(`ClientGatewayConversationChanged`: the thread's id and project, no content).

- **Source.** Each runtime relays its own thread signals
  (`AutomationStudioConversations.signals`, fired after each committed write)
  to its gateway's `conversationPush.publish` (`api/project-focus/conversation-relay.ts`, wired in
  `programs/_shared/runtime.ts` and removed by `detach`). Signals are per
  runtime, so another tenant's chats never reach this gateway. A person's panel
  thread is dropped here: the panel assistant's endpoints refuse the
  paired-client channel, so no paired client may read one.
- **Decision.** `ClientGatewayService.conversationPush` takes the conversation
  read authority, which `installPairedProjectFocus` installs beside the focus
  authority from the same change watch (`api/project-focus/authority.ts`,
  `paired-read.ts`). It decides a project's chats as `get-conversation` does
  for the approving person on the `paired-client` channel: its registered
  action on `{ kind: "project" }`, after the session-domain check, without an
  audit row (`decideUnrecorded`).
- **Delivery.** `service/project-focus/conversation-delivery.ts` sends to every
  ready person-paired session whose person may read the project, focused there
  or not, since a paired client reads any project of its domain and the
  extension's thread list spans every project. Each answer is reused per
  session and project (`access-decisions.ts`) until the authority is installed
  again at an IAM store write, an identity change, a registration or a project
  removal; one asked while access changed is asked again, and one made for
  whoever the session spoke for before is not reused. Nothing is sent without
  an authority. An answer that could not be made, or a drain that failed, is
  not a denial: the extension keeps no timer, so the change stays in the
  session's lane and is asked again after 1 s, doubling to 30 s, reset once
  everything waiting is decided, audited once per outage. It is discarded only
  on a denial or when the session ends or speaks for someone else; a
  `session.disconnected` or `session.ready` cancels the wait at once. The
  message skips the
  outbound queue, is untraced like `server.activity`, and is not replayed: a
  client reads its chats again on `server.session_ready`.

## How a paired client and the panel hear model access change

A person's model access (`ModelAccessState`: ready, no key, a key that cannot
be opened, not permitted, refused, no credit, unreachable) is pushed when it
changes, with no timer anywhere (t928). Paired clients get the state itself on
their gateway socket; the panel gets a bare signal on its change stream and
reads the Secret Keys snapshot again.

- **Paired clients.** `ClientGatewayService.modelAccessPush`
  (`service/model-access/delivery.ts`) is a port `{ setAuthority(stateOf),
  publish() }`. The runtime installs `stateOf` (`programs/_shared/model-access/`,
  `installModelAccessPush`, wired in `programs/_shared/runtime.ts`), which
  answers a ready person-paired session's person (`{ sessionId, userId,
  trustedClientId }`) with that person's state as the Secret Keys snapshot
  answers them on that session, or null for "send nothing" when that session's
  own `snapshot` call would be refused: the person is disabled, gone or
  roleless (read as the paired program route reads them), their role lacks the
  snapshot's permission, or IAM denies `secrets:Snapshot` to the paired-client
  actor the route builds (`modelAccessRecipientAllowed`, decided per recipient
  each time with the snapshot's registered action and resource, without an
  audit row; a decision that could not be made throws, so nothing is sent). The
  push and the snapshot therefore never disagree (t950). It
  calls `publish()` whenever model access may have changed: a committed Secret
  Keys change (`SecretKeysService.onModelKeysChanged`), a changed last-call or
  free-check outcome (`AutomationStudioModelAccessLedger.subscribe`), an IAM
  decision change (`subscribeDecisionChanges`) or a change of people
  (`directoryChanges` of the identity the paired route reads). The ledger is
  kept in the instance's program state (`secret-keys/model-access-ledger`), so
  a refused or empty key still reads that way after a restart. For each ready, connected, person-paired
  session the delivery works the state out again, strips the key id
  (`pairedClientModelAccessState`), validates it (`readModelAccessState`), and
  sends `server.model_access_changed` (`{ modelAccess }`) only when it differs
  from the last state sent to that session for the same person. One lane per
  session: a publish during a read reads once more after it. A read that
  throws or answers an invalid state sends nothing and is audited once per
  outage by kind only (`model_access_push.state_failed`); there is no retry
  timer, the next publish reads again. A `session.ready` or
  `session.disconnected` forgets what was last sent, because the client reads
  its state afresh once ready. Sent with `sendUnqueued` and untraced like
  `server.activity`.
- **Panel.** The change stream's `model-access` topic
  (`apps/web/src/app/api/panel/changes/topics/model-access.ts`) subscribes to
  the workspace's program runtime's own `modelAccessChanges` source
  (`GlobalProgramRuntime.modelAccessChanges`, `{ subscribe(listener: () =>
  void): () => void }`) and sends `event: model-access` with `{ version }`
  alone, coalesced with the other events. The route reads the source from the
  runtime instance it was handed (`selected.fluxiq.programs`), through the
  narrow accessor `panelModelAccessSource`, never from a module import: the panel server bundles Core into the instrumentation
  graph and the route graph separately, so a module-level hub imported by the
  route would be a different object from the one the runtime signals. The
  topic is left out while the runtime carries no such source, and a paired
  browser's stream never has it (its state comes over the socket).

## Client half

`@fluxiq/client-gateway-websocket` holds everything a client needs to keep its
side of the protocol, so each client does not rebuild it. Its parts are
domain-neutral. What one kind of client says in its hello, how it carries out a
command, where it keeps its token and queue, which acts commit, and how its
process stays alive are the host's, passed in as options and ports. The FluxIQ
web extension is one host. Usage for each part is in the
[package README](../../../packages/client-gateway-websocket/README.md).
No wire message is specific to this half: everything below is decided on the
client.

**Reconnecting connection** (`src/connection/`). `FluxIQClientGatewayConnection`
opens one `FluxIQClientGatewayWebSocketClient` per attempt and reports a
`ClientGatewayConnectionState` (`connecting`, `pairing`, `connected`,
`reconnecting`, `error`, `disconnected`). A drop or failed open retries with
doubling backoff (`clientGatewayReconnectDelay`, 1 s to 30 s by default). A
heartbeat tick calls the host's `onHeartbeat` while connected and `keepAlive`
while the socket is open but pairing or connecting; `keepAlive` sends nothing,
because an unpaired session may not send client data. For the same reason
`send` writes to the socket only once its `server.session_ready` has arrived and
its lineage is decided; until then, while the socket pairs or the gateway
checks its token, a message waits in the outbox like one sent with no socket.
Subscriptions made with
`on` follow the connection across sockets. A socket that never opened is
reported by name (`clientGatewayOpenFailureMessage`: `open_timeout`,
`closed_before_open`, `open_failed`).

**Trust lineage.** Core mints a new `sessionId` for every socket, and a
reconnect resumes the trusted client by its token, which Core rotates on each
resume. Core keys a client's active recording by that trusted client
(`ClientRecordingOwners.keyOf`, `recording-owners.ts`), so a recording survives a reconnect. The
client's queue is therefore bound not to the wire `sessionId`, which would drop
every entry on every reconnect, but to a trust lineage: one id kept while each
new socket resumes by token, and replaced whenever a socket had to pair or said
hello without a token (`clientGatewayLineageAfterReady`). This is the same unit
Core files recordings under. The connection decides it at each
`server.session_ready` and stores it in the outbox before the host hears the
session is ready. A lineage that cannot be read fails closed: a new one is
minted and the failure reported.

**Offline outbox** (`src/outbox/`). `ClientGatewayOutbox` queues what could
not be sent while the socket was down, each entry under a binding of lineage,
project and recording (`clientGatewayOutboxBinding`). After
`server.session_ready` a flush delivers, in queue order, the entries whose
lineage and project are the current ones and whose recording is none, the
current one, or one whose own `client.stop_recording` is queued under the same
lineage and project. Every other entry is dropped, because sending it would
file it under the wrong owner (`clientGatewayOutboxDeliverable`). A send that
fails mid-flush keeps only the undelivered matching tail.

The store (`ClientGatewayOutboxStore`) holds each entry on its own under a
rising number, beside a small head: the lineage, the loss record, and the
count, bytes and number range of what is held. Queueing a message reads the
head and writes the head and that one entry, whatever the queue already holds,
so a message costs the same after a long time offline as after a short one.
Only a flush, a removal by event id and a lookup by command id read every
entry. A change that lets entries go writes the head first and removes them
after, so an entry still stored under a number below the head's `first` was
already delivered or counted lost; the next flush removes it unsent and counts
what is stored again.

The queue is bounded by a byte budget (16 MiB unless the host passes its own),
and by a count only when the host asks for one; the oldest entries go first.
Every drop, including the entries a refused store write costs, is counted by
reason (`count_limit`, `byte_budget`, `write_failed`) in a loss record rather
than lost silently. The next flush sends the gateway one `client.error` with
code `client.outbox.entries_lost` (`clientGatewayOutboxLossMarker`) before the
surviving entries, carrying only the counts. A refused write never makes
`enqueue` throw: it lets the oldest half of what is queued go until a write
fits, and holds the loss until one does. The host supplies the store and so the
queue's lifetime; a browser keeps it for the browser session only.

**In-flight command reconciliation** (`src/reconcile/`).
`ClientGatewayCommandReconciliation` is the client's half of the interrupted
and reconciled results described under
[Interrupted and late action results](#interrupted-and-late-action-results). It
records each command before carrying it out (`ClientGatewayInFlightRecordStore`)
and the ids it has received (`ClientGatewaySeenCommandStore`). After the next
`session_ready` it reports a record no running command owns as interrupted
(`reportLeftovers`). It answers a repeated command id from what it already
holds instead of acting again (`answerRepeat`), and answers
`server.reconcile_command` as `running`, `landed`, `unknown` or `not_seen`
without acting (`reconcile`). An id answered `not_seen` is refused from then
on, so a late copy cannot act after Core made the act again. Core tells the
client a command is settled for good with `server.retire_commands`
(`{ commandIds }`, handled by `retire`); the client keeps what it holds for a
command, its received mark and its kept answer, until exactly that id is
retired or Core declares it will never ask about it, with no count limit and no
timer. A client built before the message ignores it.

When a session becomes ready, Core declares every earlier command it may still
ask about with `server.outstanding_commands` (`{ sessionId, commands }`, each
entry a command id and the session it was sent on). The client reads it all or
nothing (`clientGatewayReadDeclaration`) and applies it with `declared`: it
forgets the kept answers, received marks, `not_seen` refusals and session
records from before that session that the declaration does not name, reports a
record left in flight as interrupted before removing it, and never touches
anything received on a session still open or a command running now. Retirements
and declarations are applied one at a time, in the order they arrive.

How far a store vouches. The client records each session it holds
(`sessionReady`, ended by `sessionEnded`) in the same storage area as the
received marks, one key per session, and answers `not_seen` only for a command
sent on a recorded session. A store that is new or was emptied vouches for
nothing, and a command on any other session is answered `unknown`, whether its
act can last or not. A session on which a command could not be
recorded before it was carried out is no longer vouched for, in memory at once
and in storage by removing its record.

**Host-lease fencing** (`src/host-lease/`). Core serializes a resource by host
lease and refuses a command from a holder that lost it before sending. The
client checks again, so a command already on its way when the lease moved
still cannot act. `ClientGatewayHostLeaseLedger` keeps the highest lease seen
per resource key and judges each command's lease against it
(`clientGatewayHostLeaseJudgement`: adopt, current, stale, holder mismatch).
A stale, mismatched or unreadable lease earns a failed, non-retryable,
`unacted` result (`clientGatewayHostLeaseRefusal`) under the refusal codes in
`CLIENT_GATEWAY_HOST_LEASE_REFUSAL_CODES`. A command with no lease runs as
before.

**Storage area** (`src/storage-area/`). `ClientGatewayStorageArea` is the
key-value port the reconciliation stores and the lease ledger keep their
entries in, one key per entry under each one's prefix. In a browser it is
session storage, which outlives the background worker and is forgotten when
the browser closes. The area carries no claim about how long it lasts: the
reconciliation vouches only as far back as the sessions it recorded in the area
itself, so an emptied or new area answers `unknown` for every earlier command. `clientGatewayMemoryArea` is the
stand-in for a client without one.

**Session pick** (`src/session-pick/`). `clientGatewaySessionEligible` is the
one rule for which client session a host may drive: `ready`, connected, of the
host's client type, not recording, and serving the host's capability.
Core refuses commands to a session that is not `ready` (`requireReady`), so a
looser rule would only pick sessions that then fail. `pickClientGatewaySession`
takes the requested session when eligible, else the only eligible one, and
never guesses between two.

## Executing web server transport provenance

`ClientGatewayService` owns an additive, domain-neutral transport identity lease, separate from Automation Studio's native runtime module identities. Binding screens and freezes a generic descriptor before transport IO, retaining an immutable original anchor. Only the current lease may activate on listening or release on close/error; superseded leases cannot attest or clear a replacement. Missing, inactive, released, and legacy uninstrumented transports report null. A legacy rebind clears active provenance without allowing changed code to reuse the original anchor. This adds two gateway facade methods and does not change pairing, session, or socket wire contracts.

The actual server adapter lives in `packages/fluxiq/src/server/client-gateway-websocket/` (`fluxiq/server`), which apps/web and `fluxiq dev` both start; the `client-gateway-websocket` package is the client half (see [Client half](#client-half)) and holds no server code. Web startup preloads a native ESM artifact generated into `apps/web/.server-runtime/client-gateway-server.mjs`, then invokes its factory with the actual retained gateway object. This preserves ownership when Next bundles Core separately. Enabled gateway startup requires preload; the `dev` and cached `build` commands generate the artifact first. Direct Next CLI users must run `pnpm --filter @fluxiq/web gateway:build` before starting. No default production panel is started by this contract.

The generator owns the companion receipt and complete server/startup/generator/cache inventory. It hashes the executing artifact while normalizing only one self-containing payload literal, including the reader's surrounding execution semantics. This is a normalized artifact digest, not a raw full-file digest. Regenerate through the driver; never edit the artifact or receipt. The existing authenticated, `programs.read` diagnostic returns the actual gateway's listening `serverTransportIdentity` separately from native `loadedModules`; it does not infer executing identity from disk or a newly loaded route. The supported registration seam does not attest arbitrary out-of-band listeners or individual socket provenance.


## Runtime completion authority

Generic ClientGatewayRuntimeTransport forwards client lifecycle, state, snapshot,
recording and error observations. Compatibility client.action_result messages stay
available as gateway diagnostics, including unknown IDs and late results; they do
not emit authoritative runtime command.result. RuntimeService emits that result
only after its dispatch promise settles, preserving validated failure and cleared
wait fields. Public transport observers receive fewer duplicate/out-of-band
completion events. This boundary does not by itself enable durable Flow dispatch
or prove semantic outcomes; trusted run admission, executor consumption and both
production IO paths require their separate integration.

Required command outcomes use server-only authentic context registration and an
exact leased observer reference. The gateway privately issues a completion proof
only after receipt COMMIT and parsed live result validation; copied JSON and
receipt-only replay cannot issue it. Cancellation (the caller's abort signal) and
close revoke the proof before success resolution, while owned late
storage/observer work drains. The command's answer deadline does not: it bounds
only the wait for the answer, and once an answer is taken within it the window is
met and its timer is cancelled, for a required command as for any other (t1028).
Until then the window stayed armed through the receipt COMMIT and the observer,
so an answered press could be revoked as `outcome_unknown` and its run stopped as
Outcome uncertain without any doubt about the act: the 2026-11-24 downstream
sweep failed so when its test process stalled, and stalling the event loop 2-4 s
after a press's answer reproduced it every time. The work after a taken answer
stays bounded by the abort signal, close, and the runtime's own command deadline,
whose stop blocks the command run so its observer refuses the completion. An
answer that never comes within the window still asks the client by command id,
and otherwise ends `unknown`, never sent again.
The command-run owner privately accounts for that proof and consumes it only
through the actual executor's registered post-handling witness. Project SQL
checks all prior consumed receipt/history joins inside the next claim transaction;
fresh/reconstructed runs still refuse every prior claim. Legacy explicit contexts
without required registration retain existing semantics. Fresh project runs can opt into `commandOutcomeMode: "required"`. Actual node
entry privately allocates invocation identity and executing graph provenance; the
original root Flow remains the gateway wire owner. Both registered IO and Runtime
handlers carry the authentic context outside payload JSON. Consumption follows
configured record persistence and output/status/route handling; unknown, failed
capture, unsupported handler and close fence continuation. Only the audited Core
local/control implementations, policy.action and normal canonical composites are
supported; arbitrary Code/custom/native execution refuses before entry. Required
runs refuse existing-session upgrade, reconstruction and adaptive repair, retain
the restrictive stored marker, and skip model diagnosis/result judging/promotion.
Stopped runs retain/drain owned work; framework teardown drains gateway then run
owners before project SQL closes. Structural receipt handling does not attest
semantic completion or enable candidate promotion/native web execution.

### Interrupted and late action results

A client that lost a command in flight -- its background worker stopped, or its
channel to the page closed -- reports it with `status: "interrupted"`
(`ClientGatewayReportedActionResult`), or with `payload.status: "interrupted"`
beside another status, which Core reads the same. An answer the client no
longer holds is `unknown`, as any other lost answer is; no other payload word
changes how Core reads a result.

**Every command says whether its act can last.** `server.execute_action` always
carries `lasting` (`ClientGatewayActionCommand.lasting`, required): the sender
says it. For a call Core gated, Core does: the consequences it gated the call on
(an environment's command), or, for a Flow step dispatched through the runtime
transport, false only on a step Core knows is not lasting (an explicit empty
consequence list, and nothing marking the node, its action-effect floor or its
output as acting on the world) and true otherwise
(`engine/automation/node-execution/attempt.ts`, `framework/automation-service/io-policy.ts`).
A domain that sends its own commands says it from what it knows of the act. The
gateway refuses a command without a boolean `lasting` unsent
(`client_gateway.lasting_missing`, and `durable_command.invalid_command` on the
durable path), the runtime transport rejects such a runtime command, and a client
refuses one that reaches it. A client keeps it with the command to decide whether
it must keep its record before acting, never by a rule of its own. It never
changes how an answer is read. Core reads a lost answer
before anything waits on it (`client-gateway/service/action-result-reading.ts`):
whether the command was sent as one that lasts or not, it is `unknown`, its effect
ambiguous (`client_gateway.answer_lost`), whatever record the client put beside it,
on the durable path too. A client that does not know whether the act happened
cannot know that it did not, and that an act cannot last says what a second one
would cost, never what the first one did. Only a command it never received
(`not_seen`), one refused before it was sent, or an answer that is not a lost one
and states `effect: "unacted"`, did nothing. What becomes of a lost one is its
caller's to settle (see [environments](../environments.md)).

No caller, ledger or event listener meets `interrupted`: the durable ledger and
`ClientGatewayActionResult` keep their five statuses.

When the gateway has closed a command (its result taken, its reconcile answer
taken, or its outcome called uncertain or timed out) it retires it on the client
with `server.retire_commands`, but only for a session that declared
`answersReconcile`, and only to a live ready session: nothing is kept for a
client that is away. Instead, when such a session becomes ready, Core sends
`server.outstanding_commands` before any command or question on it, naming every
earlier command it may still ask about (open, with its route remembered) and the
session each was sent on, so the client forgets the rest. A failed send of either
message is dropped, and the client keeps what it had. A client that applied
either acknowledges it with `client.commands_forgotten`
(`ClientGatewayCommandsForgotten`: `retired`, the ids of the retirement, or
`declarationSessionId`, the session the declaration came on, plus `reporting`,
the ids among them it will still send a result for). Core reads it all or
nothing (`client-gateway/service/command-reconcile/forgotten-reading.ts`): a
malformed payload, another session's declaration, or an id of a command sent
to another client changes nothing and is audited as
`command.forgotten_refused`. All three are bookkeeping that nothing answers, so
a traced episode never records any of them. `server.reconcile_command` carries the command id and the session the command
was sent on, nothing else, and is asked only about a command still open. Any
answer but `landed` and `not_seen` stays `timed_out`: what the command did is
not known, whatever it was sent as, and nothing else its client says beside it
is read. One its client says is still running
says so (`client_gateway.command_running`), and the engine never makes it again
while it runs: its effect check never reads it as `not_landed`
(`engine/automation/defensive/command-running.ts`, `../automation-studio.md`).

A result for a command the gateway sent but no longer awaits -- timed out,
marked uncertain on the durable path, or closed with the gateway -- is late
(`client-gateway/service/command-history.ts`). No count or timer bounds what
the gateway remembers; each part lasts while something may still come back
for it. A command's route (where it went, so its client can be asked about it
or hear it declared) lasts exactly while the command is open, so every open
command is askable however many are open. A command whose answer Core took
(its result, or a reconcile answer that settled it) is dropped the moment it
closes, for every client, so a repeat of that answer is an unknown command.
One Core gave up on keeps its late-result record until its client
acknowledges the retirement that named it or a declaration that covered it
without naming it in `reporting`; or, when named, until its one late result is
filed; or until its client has no session left in the session registry, live
or ended. A declaration covers the closed commands of its client as they stand
when it goes out; a command that closes afterwards is covered by its own
retirement. The session a command first went to being dropped from the
registry decides nothing while its client is still known, so a late result on
the session it reconnected on is still filed. A client built before the
acknowledgement never sends one, and its commands are kept while it is known.
A command's client is the paired client behind the session it went to
(`client-gateway/service/command-client.ts`), on whichever session that client
reconnects, or the session alone where it is paired as none. The client id a
session states decides nothing here: only that paired client's reconcile answer,
late result or acknowledgement counts, and only its commands are declared to it.
A browser paired anew is another client.
A late result resolves nothing and
nobody's wait, is never committed to the durable ledger, and is still published
as the `client.action_result` diagnostic event as before. When it comes from the
client the command was sent to, on any session it reconnected on, it is also
audited (`command.late_result`) and handed to every `onLateActionResult`
listener as a `ClientGatewayLateActionResult`: closed fields only, never the
client's message, payload or target. It names the run that sent the command:
a durable command's own context, or what the optional
`ClientGatewayServiceOptions.commandOwner` hook answered when the command was
sent. The Automation Studio service records it on that run's detail
(`AutomationStudioService.lateActionResults.record`, see
[persistence](./persistence.md)).

## Gateway traces and offline trials

A gateway trace is what Core received from clients during one live episode,
captured inside the gateway (`client-gateway/trace/`): a manifest (contract
versions, the session's capabilities, the clock origin, completeness, and the
artifacts by wire SHA-256 and recorded sequence) and an ordered event log of
the commands Core sent and the inputs it took in, on a logical clock. How a
project stores, seals and addresses traces is in
[persistence](./persistence.md) ("Keyed content addresses").

**Tier 1, strict matching** (`client-gateway/trace-matcher/`,
`ClientGatewayTraceMatcher`). An offline trial runs a candidate on a recorded
trace instead of a live client: the matcher is the socket of a scoped session
on the trial's own gateway, attached with the view the trace recorded when it
claimed the session. Each action command must equal the recorded operation at
the cursor (action type, target, parameters). On a match the clock moves by the
recorded latency and the segment recorded after that operation is fed through
`receiveRaw` in recorded order, command ids translated. On a mismatch, past the
recorded end, or after an earlier gap, the command is answered at once with a
classified, non-retryable evidence gap; nothing recorded after the matched
point is ever delivered. A trace that is incomplete or recorded under another
contract is refused at load.

**Tier 2, the reevaluation port** (`ClientGatewayTraceReevaluator`,
`ClientGatewayTraceReevaluationRequest`, `ClientGatewayTraceReevaluation`). A
domain may pass a reevaluator in the matcher's input. It is asked only about a
mismatch whose reason is `argument_mismatch`: same action type as the recorded
operation at the cursor, different target or parameters, and a segment after
that operation holding exactly one readable `client.action_result` for it. A
recorded operation with withheld fields (`redacted_input`), a new operation,
one past the recorded end, one after a gap, or a refused trace is never
offered. `clientGatewayTraceReevaluationRequest` builds the request: the
command and its compared form, the recorded operation and the command it was
recorded with (`null` when withheld), the differing fields by path, the
recorded result's payload, and the artifacts recorded before the next recorded
operation. `readArtifact` returns bytes only for those listed artifacts, so a
reevaluation never sees what the client went on to report after the operation
it replaces. The answer is one of:

- `answered`: its result replaces the payload of that one recorded result (the
  envelope and the rest of the segment are fed as recorded), the cursor
  advances, and the matched entry has `answeredFrom: "reevaluated"`;
- `gap`: the command is answered with that gap, cause `reevaluation`;
- `declined`: the ordinary mismatch gap.

A reevaluator that throws, or answers anything else, is an
`incomplete_capture` gap (cause `reevaluation`), never a pass. Core stays
domain-neutral: it only asks, feeds the answer, and reads failure as a gap.

**Gap vocabulary.** `CLIENT_GATEWAY_TRACE_MATCHER_GAP_REASONS` (`gap-reasons.ts`)
holds `missing_transition`, `argument_mismatch`, `ambiguous_context`,
`missing_artifact`, `incomplete_capture`, `incompatible_contract`,
`redacted_input`, and the reevaluator's `snapshot_unavailable` and
`dynamic_content`, spelled as the Automation Studio trial evidence vocabulary
(U5, `flows/authoring/model/offline-trial/vocabulary.ts`) spells
them. A trial in which a reevaluator answered any operation carries the
evidence origin `snapshot_evaluation` beside `recorded` and `pure_computation`,
so it never reads as purely recorded, and lists those operations in
`reevaluated` (ordinal, action type, fields; never a value). Any gap makes the
trial `inconclusive`.

**Evidence only.** An offline pass never satisfies the whole-run gate:
`satisfiesAutomationStudioWholeRunGate` accepts only a live success of the
exact candidate revision, digest and goal contract, so the judged whole run
stays live.

**Seams a host uses** (exported from `framework/automation-service/index.ts`
and the client-gateway barrel): `runAutomationStudioOfflineCandidateTrial` (the
candidate trial runner on a trace environment, with an optional `reevaluator`;
refused in exploration and on a derived trace);
`automationStudioProjectSingleSubflowRebuild` (rebuilds a single-subflow
candidate from a stored build record through the builder's own submission and
assembly); `automationStudioServiceWholeTrialPorts` (the whole-candidate trial
ports a build makes, with the caller's judge and no start hook);
`automationStudioGatewayTraceServiceStore` (a project's trace store, opened and
sealed as the host writes it); and `clientGatewayTraceReevaluationRequest`, so
a tool asks a reevaluator exactly as the matcher does.

### The state engine (Answer First)

`client-gateway/trace-state/` answers a Flow from one exploration by state instead
of by a cursor: a state is the page's position plus the acts done. The rule is
`ClientGatewayTraceStateWalker`; `ClientGatewayTraceStateEngine` puts it behind the
same socket as the matcher, and everything around the rule is shared through
`trace-matcher/recorded-feed.ts`: admission, Core's real intake, the virtual clock,
id translation, reconcile answers held for their question, and the gap answer. The
matcher is unchanged and stays for what uses it. `runAutomationStudioOfflineStateTrial`
(`service/offline-trial/state/run.ts`) runs the candidate trial runner on it. **It is
wired into no live path.**

**Only what the Flow caused is fed.** A command answered from a recorded call gets
that call's own answer, wherever it was recorded, and on its first use what arrived
on its own after it. Another command's late answer is withheld and counted. A read
after an act the run did not do, a move to a state it did not earn, or anything
after an unrecorded act is a gap, not an answer.

**A read gap does not end the run.** A read or page move the recording cannot answer
gets the domain's `unansweredCall`, which says nothing was read and nothing moved, and
the run goes on, so one verdict reports every gap with the step it sits on
(`stepGaps`, `service/offline-trial/state/step-gaps.ts`). That answer is no recorded data,
and the gap it stands for leaves the verdict `inconclusive`. An act gets the failing gap
answer and its run stops: a run is never told an act landed when it did not.

**A simulated run stands on the recording's clock.** The trial's virtual clock starts at
the trace's origin, so a date filter's `now` inside the time the recording spans is the
recording's own, not a new input (`run_clock`). A `now` outside it asks about another
time, and stays a gap.

**The domain's port** (`ClientGatewayTraceStateDomain`) labels a call, says what
makes two calls one, reads an answer and may compute a read. The web port is
`domain/src/runtime/offline-reads/state-domain/` in the web repository. Its canonical
form changes nothing on the wire: every path keeps sending what it sends, and this is
how the rule reads both. Every normalisation is declared, and comes back with the
result as a normalisation: `target_form`, `wait_fields`, `new_tab`, `run_handles`,
`run_clock` and `read_asks`. Row identity, `where`, `text`, `url`, `value`, `checked` and
`ensureState` are never normalised away.

**The row computer** (`computeRead`). A list read that differs from a recorded read
of the same state only by its filter on columns already read is computed from the
recorded rows through `automationStudioRecordConditionHolds`, the same function the
page runs. A condition that reads its own value, another column, or a recorded read
that was cut short or paged stays a gap. Nothing is computed from another state.

**The verdict is pure** (`automationStudioStateTrialEvidenceResult`): no judge is
read. Same rows, acts covered and reached the end with no gap is `pass` under
`full_recorded_path`; a check failed on recorded support is `fail`
(`assertion_failure`); any gap is `inconclusive` under its own reason. Origins are
`recorded` and `pure_computation`, `liveEpisodeId` is `null`, so it can never be a
live success: a pass says the Flow fits the recording, and it is only as right as the
recording. So a recording nobody said yes to (`reference: "unjudged"`), one that read
rows and kept none, or a run that went on after a computed read changed the rows the
recording went on from, gives `inconclusive` whatever the assertions said. A run that
never ran, or whose commands never reached the recording, is `inconclusive` too, never a
fail. The trial's own bookkeeping (a result check, an end view) is not the Flow: it is
answered with a gap, counted apart, and the verdict does not read it.
The rule's nine own gap reasons are in U5 and not in the matcher's list, so what a gate
must have words for is unchanged until a state trial is wired in.

### Offline trials in builds (P6)

A build's test call runs offline first. Every build trial port does it, in the
test and repair phases and never in exploration: the subflow trial
(`core.test_subflow`) and the whole-candidate trial (`core.test_candidate`),
the project build's whole trials included. It is asked once per revision and
digest; every retest is live. The source is the build's latest eligible live
trial trace of the same scope (a whole candidate, or one subflow of a build):
a record with a trial run and a trace id, that ran, was not judged again, and
for a subflow had its entry prepared. An offline run's own trace is never a
source. The host installs the trial host (`framework/automation-service/service/offline-first/`,
`AutomationStudioOfflineTrialInstallation`) when tracing is on;
`FLUXIQ_OFFLINE_TRIALS=0` turns it off, and with it off, no source, a request
that is not the candidate's, or ports that are not live, the call runs live
and the step log says why (`not_tried`).

**Outcome mapping** (`framework/automation-service/service/offline-first/answer.ts`):

- A recorded `no` or `execution_failed` is kept as the builder's repair
  feedback, marked `checkedAgainst: "recorded_run"`. It sends no site command,
  needs no reset and takes no look at the page, and it counts toward the
  same-failure rule. It keeps `effectApplied`, so the repeat guard does not
  refuse the live retest.
- A pass runs live in the same call. A gap or an inconclusive outcome runs
  live in the same call too, with the gap step and reason in the evidence
  (`offlineCheck`). The live run is the trial itself: that subflow from its
  entry, never the whole Flow (`core.run_flow` is not offered in builder
  loops).
- An offline `yes` never stands. The gate always runs live after it, so the
  judged whole run is always a live success and an offline pass never satisfies
  the whole-run gate. Live-success accounting counts live episodes only. An
  offline pass pays the judge twice, offline and then live.
- An answer that does not match its revision and digest, or is malformed, runs
  live as inconclusive (`runtime/flow-authoring/bootstrap/offline-first/gate-step.ts`).

The offline check runs before admission, the start hook and any reset. An
offline trial makes no site change, so it needs no reset and no before/after
site reading. Its matcher takes the session view the trace recorded; when the
trace holds none it falls back to the live session's public view, which the
host supplies only when exactly one ready, unscoped, action-capable session of
the project exists. Otherwise the gap is `incomplete_capture`.

Production binds tier 1 only; no reevaluator is installed yet. Tier 2 is to be
hosted in the Core host process behind a capability.

**What the person sees.** The chat and status words are truthful about where a
test ran: "Testing your Flow on the site" for a live trial, "Checking your
Flow against the recorded run" for an offline one, and "The test didn't run:
<reason>" for a refused one (`runtime/automation-activity/candidate/offline-words.ts`,
`ui/activity-status/`). A kept offline answer says it ran against the
recording of the last live test, not the site. A setup rerun inside a subflow
trial is marked as preparation.

**Step log.** Each offline check writes `NNNN-offline/meta.json` (kind
`offline_trial`, the outcome `kept_no`, `kept_failed`, `passed`, `gap`,
`inconclusive` or `refused:<why>`, the gap step, matched and recorded counts,
timing) beside the `NNNN-reset` and trial folders; a `not_tried` note is
logged but adds no evidence for the model. See
[LLM Flow bootstrap](./llm-flow-bootstrap.md) for the trial gate it runs ahead
of.
