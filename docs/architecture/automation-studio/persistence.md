# Automation Studio Canonical Persistence

[Back to the Automation Studio overview](../automation-studio.md)


Automation Studio project artifacts are owned by the project file tree under
`.fluxiq/artifacts/automation-studio/projects/{projectId}`. Runtime
repositories are caches used by service code and tests; they are not the source
of truth for recordings, proposals, Flows, state assets, or runtime runs.

## Durable recording timelines

With a configured project runtime database, recording timelines use the typed
recording stream and immutable content-addressed event chunks. Private envelopes
use positive storage cursors; public entry identifiers and zero-based sequences
are preserved, including normal identifier reuse after an explicit undo. Reads
join the typed stream with legacy JSONL by exact identity, sequence and body.
Conflicting split histories refuse rather than guessing an offset or silently
falling back to a stale file. File-only configurations retain their read owner.

Migration `0025_recording_stream_identity_index` adds a derived recording head,
active identity rows, archived incarnation proofs and reconciliation claims.
The index stores hashes, cursors, identity metadata and counts, not another copy
of captured page bodies. Chunk descriptor changes invalidate the projection;
rebuilding it preserves historical bytes. Explicit removal appends an
incarnation-bound control and archives the removed identity, so an old control
cannot remove a fresh entry that reused its public identifier. Project deletion
unlinks only that recording's exact chunk references and retains unrelated
references and shared objects.

Append retries may recover already-landed timestamps and offsets only when the
caller originally omitted those owner-assigned fields and the durable identity
and body proof match. Supplied source-event/correlation identity and all caller
metadata remain part of admission. A complete uncorrelated packet identical to
a removed packet remains ambiguous and refuses; this is not a general gateway
exactly-once guarantee. Durable head counts cannot be overwritten by a delayed
older summary. Finalization preserves the first completed end time and refuses
ordinary late appends or removals.

Public rename, note and registered domain-event writers keep their hydrated
input and response semantics. Before persistence, an already-ref-bearing
snapshot is compared with its durable snapshot object and its hydrated `state`
copy is removed. Conflicting ref/body pairs refuse. The normalized recording
is published to the canonical repository cache only after durable persistence;
failed writes do not publish a speculative hydrated mirror. Completion and
removal recovery reconcile stale cache entries from the typed owner.

Finalized legacy backfill uses a private single-use claim tied to the complete
timeline digest, end time, count, head generation, cursor range and exact chunk
SHA. Descriptor insertion rechecks and consumes that proof. After a writer dies,
only an OS `ESRCH` result plus an exact SQL compare-and-swap can transfer its
claim; live, permission-denied, unknown or reused-live PIDs refuse. This recovery
requires all writers to share one host and OS PID namespace. It does not support
cross-host or cross-namespace claim recovery, expiry-based takeover or reopening
completed recordings. Process and storage tests cover this owner; live browser
recording-drain performance remains a separate validation requirement.

## Other persistence foundations

The internal normal-input binding owner keeps its project head at
`input-basis/owner.json` through the existing program-document transaction owner.
The head contains opaque owner/binding IDs, monotonic revisions, trusted scopes,
ordered producer references and immutable snapshot references. Exact nonsecret
values live in private dataset snapshots; unchanged values and producer references
reuse a revision, while A-to-B-to-A advances it. Snapshot creation and read-back
precede the head compare-and-swap, so a failed head write cannot publish an orphan
snapshot as authority. Both a project root and persistent dataset storage are
required. Corrupt state and storage errors do not create replacement authority.

Scope, secrecy and producer authority are injected trusted ports. Missing authority
or an active/unverified secret context yields unknown before publication. Reopening
rechecks scope, current revision, stored values and producer references. Runtime
leases expose isolated execution copies, serialize only their reference and release
their live copy on close. Per-operation cancellation preserves its original reason;
an already-started storage commit may finish, but cancellation returns no receipt.

The service's graph-entry adapter (`service/input-basis/execution/`) is the trusted
producer for a run's root inputs. Each layer the run assembled is observed in its own
slot, the entry's producer id followed by the layer's role, and the entry's revision
names those layer revisions in overlay order; scope authority admits only the run's
own project, task and principal. A layer slot answers secrecy only for exactly the
authenticated layer's values, and the entry only for exactly their overlay and issued
producers. A `revision` origin reopens a binding this owner issued earlier, so its
values never leave the owner's private snapshots for a new kind of record. Every
origin is authenticated before the first write, so an unknown origin writes nothing.
This foundation proves a stored normal binding only: engine-use evidence, secret
continuity and replay admission require their own integration.

Immutable source occurrence snapshots live in the project's SQLite database, independently of runtime runs. The store lives under `framework/persistence/automation/project/dataset-occurrences`, with its additive schema under `dataset-occurrence-schema`. `AutomationStudioRunDatasets.createImmutableSnapshot({projectId, rows})` accepts sanitized `{occurrenceId, row}` values and returns `{snapshotId, count}`; task memory holds that opaque reference. Migration `0037_dataset_snapshots` adds snapshot metadata and ordered occurrence rows. It is additive and independent of the run-batch evidence migration. Creation writes metadata and all occurrences in one transaction; duplicate occurrence IDs and non-JSON values refuse the entire snapshot. Duplicate row values remain separate occurrences.

`readImmutableSnapshotPage({projectId, snapshotId, cursor?, limit?})` reads that immutable order, with a cursor bound to the snapshot and an explicit empty page for an empty snapshot. A missing snapshot is `null`. Snapshots survive process restart and remain isolated by the owning project database. The API provides no overwrite, creates no runtime session, and computes no digest of row contents. Callers retain secret references rather than resolved secret values. Snapshots remain project data until the owning project is removed; they are never browser cache.

Project stores compose administration and independently owned migrations with
`automationStudioSchemaMigrationOrder`, which copies and orders them by exact
ID before the strict migration runner validates them. Duplicate IDs remain
errors. New administration migrations cannot put older private migrations out
of order, and an older pending migration can still apply after a newer one is
installed without rewriting either migration's identity or checksum.

When typed runtime storage is configured, failure to open or write a run detail
propagates its original cause, including on the first write. A legacy detail
file cannot replace the SQL parent that run datasets need. Explicit file-only
configurations retain their legacy writer. The one exception is an unavailable
(closing or closed) store at open: the detail is written to the legacy file and
the next typed save merges it back, because a run that loses its store must end
failed, never throw (t258), and the closed pool refuses dataset writes too, so
no dataset row can exist without its run row.

Run capture batches retain private result evidence in the nullable
`evidence_json` column added by `0036_run_dataset_evidence` (`project/batch-evidence`).
Rows and their provenance are written in the same transaction, so rollback
cannot associate surviving rows with a failed page capture. Evidence records
the source step, version, conditions, fields, list identity, place, kept rows,
left-out account and coverage before result processing. Dataset processing
can sort, dedupe or project the answer without inferring where its rows came
from. Legacy null evidence remains explicitly missing; a validated empty
page remains a recorded page with zero kept rows. Evidence never becomes an
exported cell or changes the declared output schema.

The isolated `framework/persistence/automation/project/accepted-state` foundation stores explicitly supplied
complete visual-project snapshots in project SQLite. Its immutable snapshot and
staged/tombstoned head are written with the existing unit-of-work mutation result
in one transaction. Full epoch/generation/content bindings provide CAS; an
idempotent replay returns its recorded binding, which may precede the current
head. Strict joined reads and reconciliation refuse corrupt or uncertain state.
Opening creates no head and never captures, adopts, repairs or changes legacy
documents, graph rows or execution state. Every result retains unsupported
production authority. JSON, code-source, global/cross-project dependencies and
all publication-dependent scope are unsupported. Snapshot/request payloads are
bounded to 32 MiB canonical UTF8; no truncation or history pruning occurs. Production
cutover requires separately reviewed explicit adoption and all-reader/all-writer
participation, authorization and trusted verification; candidate promotion remains
closed.

The isolated `framework/persistence/automation/project/authority-guard` foundation coordinates trusted legacy
mutation owners under original project IDs. Opening creates/migrates infrastructure
SQL; it is not a project existence or admission check. A durable pending claim
commits before the external operation. Whole-operation digest receipts advance one
legacy revision; replay returns receipt-only evidence and never repeats the callback.
Pending/unknown claims never expire and prevent capture admission. Capture compares
the full revision and unresolved claims atomically, then blocks later legacy claims.
Release requires the exact recorded read-only capture owner and a final SQL CAS;
caller success flags cannot unlock it. Producer result/release digests are trusted
owner assertions, not independent semantic proof. This foundation activates no
snapshot/head and wires no ordinary writer, capture, compiler, reader, executor or
promotion path. All-writer instrumentation and draining older uninstrumented
writers remain prerequisites for any original-project adoption.

Monolithic Flow graph import into project SQLite checks for revision 1 and
writes the Flow, revision, nodes, edges, regions, operation history, partition
counts and their FTS/bounds indexes in one `BEGIN IMMEDIATE` transaction.
Every helper receives that transaction's SQL executor; it must not enqueue a
database call behind the transaction. Concurrent import owners serialize the
decision, and a failed write rolls back this import so a reopened owner can
retry it. A lost COMMIT acknowledgement remains uncertain until storage is
read again: a complete committed import returns `already_imported` on retry.
The importer owns its transaction and must be called outside another queued
project transaction. This does not make parent/router/subflow bootstrap writes,
JSON documents or global projections atomic, and does not repair partial
revision-1 imports left by an older build.

The v2 scalable architecture is certified with the Phase 12 report described in
`docs/operations/automation-studio-scale-certification.md`. Release candidates
must attach passing evidence for the full scale matrix, 24-hour stream and
subscription soaks, crash recovery, heap retention, critical query/payload
budgets, backup restore, deterministic compiled-plan replay, documentation
freshness, and feature-flag removal gates before the legacy compatibility path
is retired.

The canonical project layout is:

```text
projects/{projectId}/
  project.json
  hierarchy.json
  workspace.json
  indexes/
    recordings.json
    proposals.json
    flows.json
    routers.json
    subflows.json
    instructions.json
    change-proposals.json
    runs.json
    adaptations.json
    adaptation-policies.json
    objects.json
    pipeline.json
  recordings/{recordingId}/
    index.json
    recording.json
    timeline.jsonl
    snapshots/
    objects/
    derived/
  proposals/{recordingId}/{proposalId}/
    proposal.json
    generation.json
    review.json
    objects/
  flows/{flowId}/
    flow.json
    router.json
    instructions/
    subflows/{subflowId}/
      subflow.json
    change-proposals/{proposalId}/
      proposal.json
    adaptations/{adaptationId}/
      adaptation.json
    adaptation-policies/{policyId}.json
    source/
    publications/
  runtime/runs/{runId}/
    run.json
    route-decisions.jsonl
    subflows.jsonl
    interventions.jsonl
  runtime/sqlite/
    global.sqlite
  objects/shared/
```

Indexes are lightweight navigation summaries. List/sidebar reads use them
without hydrating timelines, proposal graphs, screenshots, or state snapshot
objects. Full documents are loaded only when a tab or operation requests them.
The proposal workbench uses `get-proposal` to hydrate one selected proposal by
ID; project refresh must not call the broad `list-pipeline-artifacts` endpoint
just to make proposal rows clickable.

Project change feed rows are the normal synchronization contract between
mutations and the browser. Each row carries project ID, entity kind, entity ID,
operation, revision, changed timestamp, and optional parent or hierarchy scope.
Normal mutation paths invalidate cache entries by those typed entity IDs only;
they do not implicitly include the `root` summary resource. Payload-free create
events or unsupported delete events may emit a recovery diagnostic, but the
caller must choose an explicit reload/recovery path before hydrating broad
project state again.

## Browser Cache Ownership

Canonical project files, indexes, and SQLite rows remain authoritative. The web
feature has two non-canonical acceleration layers:

- an in-memory data cache with TTL and typed project/resource scopes for
  summaries and selected domain documents; and
- a UI cache for workspace preferences and hierarchy sidebar state, keyed by
  schema version, user, project, and cache kind.

The UI cache backend is an interface, not a browser-product dependency. The
current local fallback uses bounded `localStorage`; the program-API adapter
mirrors the same envelopes through project UI-cache endpoints. Hydration and
writes run as idle/background work, writes are debounced, and both project
generation checks and per-surface revision checks prevent a late cache read
from overwriting a newer project interaction. Project opening records the
workspace preferences revision and hierarchy UI revision after reset. Durable
or cached state may replace one of those surfaces only while its recorded
revision is still current; interacting with the workspace or hierarchy makes a
later response stale for that surface without blocking hydration of unrelated
project data.
Durable `workspace.json` preferences preserve the complete declared state for
each view, including its selection when the view records one. The selected
Flow editor node also carries its owning Flow ID, allowing project reload and
tab reopen to restore the graph without confusing an inspector selection for a
different graph. Persisted selections are validated before hydration publishes
them. Pointer-hover state, open overlays, and hydrated domain documents are not
part of the workspace record.

Model calls persist nothing that authorizes them. A call is made for a caller
(`actorUserId`, `actorSessionId`) and releases that person's key through a
one-use Secret Keys session reveal authorization, which is a process-local
capability, not a project artifact. Login credentials, password-derived reveal
keys, and resolved provider secrets are never written to Flow/run/cache/database
storage. Secret Keys owns and zeroes the derived key on one-use consumption,
failure, key update/rotation/delete, active expiry, or shutdown. When Secret
Keys re-seals a key, it swaps the held derived keys and zeroes the old buffers.
A re-seal that upgrades an older seal replaces the key for every holder. A
re-seal after the key owner's own password change replaces it only in that
user's sessions and revokes every other holder, including an outstanding reveal
authorization. The production web owner closes the old framework instance on
reload and closes the active instance on SIGINT/SIGTERM, which drains Secret
Keys authorizations. A process restart therefore invalidates every outstanding
reveal authorization and the held-key cache.

Neither cache owns Flow, run, recording, instruction, adaptation, or State
truth. Warm mounted views may preserve local component state during a session,
but arbitrary hydrated detail is not promised across reloads. Cache misses and
stale entries must fall back to bounded asynchronous reads behind a stable
loading surface; they must never block selection or authorize a mutation.

## Reusable sanitized LLM context

Automation Studio exposes a domain-neutral, project-local persistence seam for
reusing sanitized LLM context. The seam is disabled unless its store is opened
with `enabled: true`; existing projects migrate additively to an empty index and
LLM creation or adaptation behavior is unchanged until a caller explicitly
opts in.

`AutomationStudioProjectReusableLlmContextStore` records exact project, Flow,
optional Subflow, and domain scope together with evidence-schema and sanitizer
versions, opaque compatibility tags, outcome/reviewer and applied-validation state, source run and
adaptation IDs, content digest and byte count, and fixed creation, last-use, and
expiry timestamps. The prompt projection is canonical JSON in the project's
content-addressed object store. SQL filtering uses metadata only, then hydrates
only the bounded unexpired result page. A last-use touch does not extend
absolute expiry.

The v1 boundary limits a projection to 12,288 UTF-8 bytes, 256 JSON items,
eight levels, and 2,048 bytes per string; compatibility tags and source IDs are
also bounded. Persistence rejects common credential, header, and token field
names. Domains remain responsible for producing and versioning their sanitized
schema and for ensuring values are safe—the generic store does not interpret
domain tags or accept raw recordings, provider messages, or domain-specific
evidence.

Reads are isolated by the project database and support exact Flow/Subflow,
domain, evidence-kind, schema, sanitizer, and compatibility-tag filters.
Expired records never appear in `get` or `list`; bounded purge, exact-scope
clear, and individual delete remove the record and its object reference, after
which normal unreferenced-object collection removes content. Rejection or
reversion can be retained explicitly in reviewer/outcome state for later
ranking policy, but this first storage slice performs no retrieval ranking,
prompt packing, provider calls, authorization expansion, or automatic action.

The next service slice places status, list, get, delete, scope-clear, expiry
purge, and deterministic packing operations behind Automation Studio's
authenticated program API. Read operations require `programs.read`; lifecycle
mutations require `flows.write`; every project operation additionally verifies
that the project belongs to the request's domain scope. List responses omit the
prompt projection, while get and packed responses can hydrate only bounded,
sanitizer-versioned records. Lifecycle and packing audits retain IDs, scope,
counts, byte/token accounting, and disposition only—not prompt content.

Project content storage exposes a generic `AutomationStudioProjectContentProtection`
boundary. Its built-in AES-256-GCM adapter accepts a host-owned key resolver;
Core does not create, persist, derive, or log those keys. The resolver selects a
current key for writes and resolves the exact recorded key ID for reads, so a
host can rotate keys while retaining old keys. Retiring a key is a host-run
re-seal followed by dropping the key (see "Host key retirement" below); a key
dropped before that loses whatever is still sealed under it.
Authenticated additional data binds every object to the provider, project ID,
media type, and key ID. Ciphertext integrity, object digest, and byte count are
verified before decryption. Missing providers, unavailable or malformed keys,
unknown/malformed envelopes, altered ciphertext, and changed bound metadata all
fail closed.

Secret Keys and Identity Access encryption remain purpose-specific and are not
reused as project-content crypto. Existing unencrypted project objects remain
readable without migration; protected writes are opt-in per object. Reusable
LLM context remains feature-off by default, and its write endpoint is enabled
only when the feature and a host-supplied content-protection provider are both
configured. Otherwise status reports
`reusable_context.content_protection_unavailable` and writes fail closed. Core
does not provide host key custody.

**Keyed content addresses (2026-10-20, t745).** A plain SHA-256 of sealed
content stored beside it lets anyone holding `project.sqlite` tell equal content
apart and confirm a guess about it. In a project opened with a content
protection, every address of protected content is therefore an HMAC-SHA256
under a per-project **address key**:

- *Key custody.* On the first protected open Core generates a random 256-bit
  address key, seals it with the host's protection (media type
  `application/vnd.fluxiq.content-address-key`, so the seal binds the project)
  and stores only the sealed form in `content_address_keys`. The host's
  resolver stays the only root secret; Core never derives from or sees host key
  bytes. The address input is length-prefixed and carries a closed domain, the
  project ID and a context, so addresses never cross projects or kinds of
  content. A current key that does not open fails the store's open.
  `rotateAutomationStudioContentAddressKey` adds a new current key and keeps the
  retired ones (a retired key that no longer opens is reported unavailable and
  only rows under it fail). A host key rotation leaves the address key as it is.
- *What is keyed.* Sealed content-store objects keep their ID (the SHA-256 of
  random-IV ciphertext, which leaks nothing) and gain a keyed
  `content_address` over media type and plaintext, used to deduplicate equal
  sealed content within the project and verified after every open. Client
  gateway trace chunks are addressed by the keyed HMAC and cut with a gear table
  derived from the key, so neither digests nor chunk lengths confirm a guessed
  body; trace artifact rows hold a keyed digest; trace manifests, which carry
  the artifacts' wire SHA-256, are sealed. Reusable LLM context
  `content_digest` is keyed (same 64-hex shape, equal only within a project).
  Wire digests the client computes (trace-artifact and state-asset uploads,
  `metadata.trace.artifacts`) stay plain SHA-256, and a project without a
  protection keeps SHA-256 addresses, since its content sits in the clear beside
  them.
- *Migration.* Schema changes (0033-0035) are additive and nullable; every row
  records its form, and reads accept both. Each protected open rekeys rows still
  unkeyed or under a retired key in guarded batch transactions: object
  addresses are backfilled; old trace event bodies (old-form chunks, inline
  JSON, 0030 objects) are re-cut into keyed sealed chunks; old chunks are
  deleted only once no old-form event names them; unsealed trace artifacts are
  stored sealed; manifests are sealed; reusable digests are rekeyed. A row that
  fails its old-form check stays as it is, counted, and still fails when read.
  A crash resumes at the next open.
- *Removal.* Project connections run `pragma secure_delete = ON`. A batch that
  replaces or deletes an old form records a scrub request in its own
  transaction, and every protected open honours it (VACUUM, then a truncate
  checkpoint), clearing it only on success. A released object is deleted with a
  pending-removal row in one transaction, and every content-store open removes
  pending files. Code from before t745 fails closed on keyed rows rather than
  returning wrong data; restoring full readability for it means restoring the
  pre-upgrade database.

**Host key retirement (2026-10-20, t747).** Everything a protected project
seals stays under the host key it was sealed with: content-store objects (trace
artifacts, reusable contexts), client gateway trace chunks and manifests, and
the wrapped address keys in `content_address_keys`, current and retired. A host
key rotation alone moves nothing, so a host retires a key in this order, which
the `AutomationStudioProjectContentProtection` JSDoc states too:

1. make the new key current while the old key ID still resolves;
2. run `resealAutomationStudioProjectContent({ pool, projectId, protection,
   retiringKeyIds })` for every project until it reports `complete`; it is safe
   to interrupt, and a rerun picks up exactly what is still under a retiring
   key;
3. only then stop resolving the old key ID.

The job selects by envelope, not by cursor: the protection's optional
`sealedKeyId(encryption)` names the key a sealed form was made under (the
AES-GCM adapter reads its authenticated envelope), and a provider without it is
refused. Before anything is written it also refuses a host whose fresh seal
still names a retiring key, and every later seal is checked the same way. Each
batch is one transaction guarded by compare-and-swap on the sealed form it read,
so a concurrent writer or rekey is never overwritten and a crash rolls back only
the open batch. Chunks, manifests and address keys are re-sealed in their rows;
digests, key IDs and indexed columns stay. An object is re-sealed in place: a
new file at the new sealed form's SHA-256 (recorded as pending removal before it
is written, so a stop leaves nothing the next drain keeps), then one transaction
moves the row to it (object ID, references and content address unchanged) and
releases the old file, which the drain removes. Readers that raced the move read
the row again once on a missing file, and a writer reusing the object by its
address commits its reference to the moved row. After the first pass the job
keeps passing over every kind until a whole pass finds no readable item under a
retiring key, so an item a stale process sealed under the old key just before
the switch is caught. Items that no longer open are reported by kind and ID as
`unreadable` and never rewritten; they were already lost. Each re-sealing batch
requests a scrub and the job honours it at the end, after draining old object
files, so no old sealed form survives in a free page, the WAL or an object file.
The result reports re-sealed counts per kind, `unreadable`, `filesNotRemoved`,
the scrub status and `complete` (no readable item left under a retiring key and
every old object file removed). Trace tables a project never created are
skipped, not migrated. No migration is involved.

Reusable-context selection exact-filters scope, evidence/sanitizer versions,
and opaque compatibility tags in storage before pagination. There is no
ranking: records are packed newest first by creation time, then by record ID,
and each item carries its outcome, review and validation state for the model to
weigh. Rejected or reverted outcomes/reviews are not packed as positive
context. Of two records with the same content digest the newer is kept, so a
duplicate contributes zero additional prompt bytes. Every other eligible record
the store returns is packed whole: the five-record cap and the byte cap (the
smaller of 8,192 bytes or ten percent of `maxInputTokens`) were removed on
2026-09-30. The store pages by `limit` (at most 100) and `offset`, and packing
reads every page (`listEvery`); until 2026-09-30 it read one page of 100.

Creation and runtime-adaptation entrypoints can request this packet explicitly,
but retrieval remains a service responsibility: the provider-neutral harness
does not open storage. A host projector converts current sanitized evidence
into the domain-neutral exact-match descriptor. Retrieval is attempted only
after a fresh current inspection (evidence-loop output for creation or captured
failure evidence for runtime adaptation). The packed projection cannot contain
selector/target fields and cannot authorize actions. Safe packing audits and
proposal/run metadata record hit/miss, fresh/reused counts, and selected
record/run/adaptation IDs without storing prompt content.

Stable file document IDs are:

| Artifact | Full document | Summary index |
| --- | --- | --- |
| `RecordingSession` | `recordings/{recordingId}/recording.json` plus `timeline.jsonl` | `indexes/recordings.json` |
| State snapshot/object | `recordings/{recordingId}/objects/` or `objects/shared/` | `recordings/{recordingId}/index.json` and `indexes/objects.json` |
| Policy proposal | `proposals/{recordingId}/{proposalId}/proposal.json` | `indexes/pipeline.json` and proposal summaries |
| Recording Flow proposal | `proposals/{recordingId}/{proposalId}/proposal.json` | `indexes/pipeline.json` and proposal summaries |
| Canonical Flow | `flows/{flowId}/flow.json` | `indexes/flows.json` |
| Flow router | `flows/{flowId}/router.json` | `indexes/routers.json` |
| Flow subflow | `flows/{flowId}/subflows/{subflowId}/subflow.json` | `indexes/subflows.json` |
| Scoped instruction | `flows/{flowId}/instructions/{instructionId}.json` or `instructions/{instructionId}.json` | `indexes/instructions.json` |
| Change proposal | `flows/{flowId}/change-proposals/{proposalId}/proposal.json` | `indexes/change-proposals.json` |
| Flow run detail | `runtime/runs/{runId}/run.json` plus JSONL sequence mirrors | `indexes/runs.json` and SQLite `flow.runs` |
| Flow adaptation | `flows/{flowId}/adaptations/{adaptationId}/adaptation.json` | `indexes/adaptations.json` and SQLite `flow.adaptations` |
| Adaptation policy | `flows/{flowId}/adaptation-policies/{policyId}.json` | `indexes/adaptation-policies.json` |
| Flow source | `flows/{flowId}/source/` | Flow metadata |
| Runtime run | `runtime/runs/{runId}/run.json` | runtime index |

Route testing is read-only and performs no persistence. The test-flow-map-route-condition endpoint accepts a canonical condition expression and structured sample input/state, evaluates it with the runtime matcher, and returns only the match result and explanation.

The mutate-flow-map-route endpoint owns atomic move_up, move_down, duplicate, toggle, and delete commands. The service reads one canonical router, applies the command, normalizes route order, validates the complete result through saveFlowRouter, and performs one persistence write. Duplicate IDs are newly generated and duplicate names are collision-safe.

Route condition edits distinguish omission from removal. SaveFlowMapRouteRequest.clearCondition tells AutomationStudioService.upsertFlowMapRoute to remove both the canonical condition and its readable summary; omitted condition fields continue to preserve compatibility for partial callers. Visual text, number, and boolean controls serialize expected values with their intended JSON type.

Router fallback behavior is a first-class validated router mutation. The save-flow-map-fallback endpoint persists either a subflow target or a terminal message through AutomationStudioService.setFlowMapFallback; it does not synthesize a route rule. Group lifecycle metadata remains on the canonical router document, and deleting a group removes group references while preserving its routes.

Visual Flow drafts are recovery data, not canonical project artifacts. The web editor stores one JSON-safe draft record per project/Flow in browser storage under an encoded `fluxiq:automation-graph-draft:` key. Each record includes `baseUpdatedAt`, `savedAt`, and the React Flow graph presentation needed to restore the editor. Writes are debounced and navigation cleanup flushes the latest pending draft. Successful canonical saves and explicit discard remove the record.

Canonical Flow saves use optimistic concurrency. `SaveFlowRequest.expectedUpdatedAt` carries the revision from which the draft began. `AutomationStudioService.saveFlow` compares it with the currently persisted Flow before mutation and throws `FLOW_SAVE_CONFLICT` on mismatch. The handler performs no repository, source-file, generated-config, or index write after this rejection. Callers that omit the field retain compatibility, while interactive editor saves always provide it.
Newly created subflows receive a dedicated canonical Flow document for their
internal graph. The subflow stores that Flow ID in `graphFlowId`, and the graph
Flow records `metadata.subflowGraph`, `metadata.parentFlowId`, and
`metadata.parentSubflowId`. This keeps subflow graph drafts and saves isolated
from the parent Flow's router and top-level graph. Subflow-specific settings are
stored on the `AutomationStudioFlowSubflow` document: role, route tags, input and
output mappings, local instruction IDs, and an optional proposal-mode override.
Clearing that override removes the field so runtime policy inherits from the parent Flow. Settings resolve mapping choices from canonical parent/subflow Flow interfaces and persist only their stable port IDs after name/type validation. Instruction bindings likewise persist stable instruction IDs selected from compact named summaries. Lifecycle changes continue through the dedicated enable, disable, and archive mutations instead of adding a second status write path. Interactive Subflow Settings writes carry expectedUpdatedAt; AutomationStudioService rejects stale revisions with SUBFLOW_SAVE_CONFLICT before mutation. Flow Settings already uses the canonical SaveFlow expectedUpdatedAt contract. Both clients preserve local drafts on conflict and require an explicit reload/review rather than silently overwriting concurrent changes.

The Flow summary index carries subflow ownership plus compact hierarchy metadata
so workspace navigation can exclude internal graph Flows and reconstruct subflow
rows, display names, category placement, recursive Subflow containers, and their scoped objects without
loading every Flow document. The hierarchy summary contains navigation metadata
only; graph nodes, edges, settings, and other Flow detail remain in `flow.json`.
Indexes created before ownership or hierarchy fields use missing metadata-version
markers. The first summary read repairs that legacy index once from canonical
Flow documents and persists both markers; later reads remain summary-only.
Partial Flow updates and deletes preserve a missing marker until the complete
repair runs.

Hierarchy navigation has a dedicated SQL sibling-page contract. The
`list-project-hierarchy-children` endpoint accepts `projectId`, an exact
`parentId` (or `null` for roots), an opaque cursor, and a bounded limit. The
repository filters deleted rows in SQL, constrains the query to that exact
parent, and orders by `sort_key, entry_id`. Its cursor carries both ordering
values, so equal sort keys remain stable across pages. The service defaults to
100 rows and clamps requests to 1-500; the browser decoder applies its own
250-row safety bound, while the hierarchy pager requests the smaller UI row
page size.

The browser owns independent sibling-page state per parent. Its pager tracks
cursor, `hasMore`, loading, invalidation, and errors by parent key, aborts stale
project requests, and exposes exact-parent load-more and retry commands. SQL
rows are merged by stable hierarchy entry ID with static/system nodes already
available from project summaries. Static nodes remain visible during project
activation and first-page hydration, and a remote row never duplicates the
same static ID. If an older project has no SQL hierarchy rows, the first
cursorless empty read imports the legacy hierarchy once and retries the page.
This compatibility import does not make the file summary the ongoing paging
engine.

Subflow directory summaries are synchronized into the project SQLite store as
`flow.subflows` records. `list-flow-subflows` applies Flow, status, role,
case-insensitive name/ID search, sorting, count, limit, and offset in SQL.
Canonical Subflow writes update JSON detail, the compatibility summary index,
and SQLite; deletion removes all three. Modern `saveFlowSubflow` writes always
persist a `graphFlowId`, generating the deterministic
`{flowId}.{subflowId}.graph` ID when the caller omits it.

Older canonical Subflow JSON without `graphFlowId` remains read-compatible.
When that record is projected into SQL, the service derives the same
deterministic ID, loads an existing graph Flow when present, or synthesizes and
persists an empty isolated graph Flow from the parent Flow before inserting the
Subflow SQL row. This compatibility projection does **not** rewrite the older
Subflow JSON document or its compatibility summary. Canonical backfill occurs
only if the Subflow later passes through the normal save path; summary-version
or SQLite projection repair must not be interpreted as detail-document
backfill.

Router SQL projection is dependency ordered. Before replacing a Router
projection, the service resolves every Subflow referenced by a route or
fallback and projects that Subflow and its resolvable graph Flow first. Router
foreign keys therefore never depend on Router-first fixture or migration
ordering. Duplicating a Subflow clones its canonical graph into a new
independently owned graph Flow. Deletion removes that graph Flow plus the
Subflow JSON and summary records, and is refused while any Router route or
fallback still targets the Subflow. In-memory installations preserve equivalent
filter and paging semantics. The SQL directory contract is guarded with
10,000-summary deep-page and combined-filter tests; each local query must remain
below 500 ms and no response may exceed the 50-row UI cap.

## Router, runtime, and diagnostic paging contracts

Automation Studio paging cursors are opaque base64url envelopes at version 1.
Every envelope binds a stable owner, a hash of normalized filters, and the last
sort tuple. A cursor from another project object or another filter set is
rejected rather than silently restarting or changing the result set. New list
clients should use the cursor. The legacy runtime action offset and runtime
event `afterSequence` inputs remain read-compatible while cursor consumers are
deployed.

| Collection | Cursor owner and stable sort tuple | Filters and totals | Request limit | Supporting index |
| --- | --- | --- | --- | --- |
| Router subflow targets | `subflow-targets:{flowId}`; `lower(name), subflow_id` ascending | status, role, case-insensitive name/ID search; exact total | default 50, maximum 200 | `subflows_target_lookup_idx(parent_flow_id, status, name, subflow_id)` |
| Router routes | `router-routes:{routerId}`; `priority, route_id` ascending | group/ungrouped, active/disabled, case-insensitive route/target search; exact total plus active, disabled, and per-group counts | default 100, maximum 200 | `router_routes_page_idx(router_id, group_id, enabled, priority, route_id)` |
| Router target references | no cursor; one bounded batch of at most 50 Subflow IDs | exact route-plus-fallback total per target and a capped route preview | default 20, maximum 200 per target | `router_routes_target_page_idx(router_id, target_kind, target_subflow_id, priority, route_id)` |
| Run actions | `run-actions:{runId}`; `sequence, attempt_id` ascending | no ordinary filters; exact total from the run projection | default 50, service maximum 100 | `runtime_action_summaries_page_idx(run_id, sequence, attempt_id)` |
| Run events | `run-events:{runId}`; sequence ascending | no ordinary filters; `hasMore` and last sequence from chunk metadata | default 100, maximum 200 | ordered `runtime_event_chunks` sequence bounds and stream chunk indexes |
| Project problems | `project-problems:{projectId}`; severity rank, source, problem ID ascending | severity, source, open/resolved status, object scope, and text search; exact total and severity counts | default 100, maximum 200 | bounded server diagnostic source; it does not call the broad Studio snapshot |
| Client Gateway items | `client-gateway:{sessions|pairings|trustedClients}`; public item ID ascending | case-insensitive scalar search; exact per-kind total plus summary counts | default 50, maximum 200 | Gateway-owned live maps; snapshots return counts and empty collections |

`get-flow-router-summary` returns fallback and group metadata without route
rules. Group description, explicit order, status, collapsed state, timestamps,
and metadata are columns added by migration
`0012_router_runtime_summary_details`; mappings preserve them in both
directions. `list-flow-router-routes` returns one SQL page and its counts, and
`get-flow-router-graph-summary` returns compact nodes and edges for one page.
`list-flow-router-target-references` accepts at most 50 Subflow IDs, reports
an exact reference total for each, and returns only a capped preview. Migration
`0013_router_target_reference_index` owns its lookup index. Preload,
instruction targeting, and runtime readiness use the Router summary; Subflow
directory and settings reads use the compact reference batch. The Router UI
does not obtain a full route map and then slice it locally.
Searchable target pages make subflows beyond the first 100 reachable without a
full subflow-directory load.

Runtime migration `0011_router_runtime_scaling` adds scalar action summaries.
Migration `0012_router_runtime_summary_details` adds definition ID, route,
comparison status, and message summary fields. New writes populate those fields
from the real action attempt. Legacy rows carrying the additive migration's
`unknown` definition default are detected and reprojected from the event
stream before they are returned. Ordinary action pages exclude evidence,
effects, and raw JSON; `get-flow-run-action-detail` loads one selected action.
Runtime event pages omit payloads, append by event identity, preserve the
existing scroll coordinate, and virtualize rendered rows.
`get-flow-run-event-detail` loads one selected payload. Browser requests use
both abort signals and generation checks so obsolete pages or details cannot
replace the active run.

A run's event stream holds the kinds `run_summary`, `route_decision`,
`subflow_execution`, `action_attempt`, `recovery_attempt`,
`handler_execution` (one lifecycle handler that ran, folded into the detail's
`handlerExecutions` by `executionId`) and `intervention`.

The runtime stream store (`framework/persistence/automation/project/runtime-stream-store.ts`)
writes a batch of events as consecutive chunks of at most 2,000 events each (the
`maxEvents` default), so a long run's detail (a 10,000-action run) is never refused as
one oversized chunk. Every action row is built, and so validated, before the first
chunk is written; each chunk is then followed by its own action rows and by moving the
run's `last_event_sequence` and action count past it. Splitting is by event count only:
a 2,000-event chunk over the chunk byte limit is still refused. Reading a run back for
its detail or for the next save (`readRunForUpdate`, `saveFlowRunDetail`) reads every
event, 500 per page, with no total cap; a cap once read a long run short and its next
save appended the missing events again. An action page row's `order` is the action's
own order from its detail record; the stream sequence stays in `metadata.eventSequence`.

The migrations are additive. The full `get-flow-router` endpoint remains only
for runtime execution, mutation internals, exports, and documented legacy
compatibility; browser preload, list, settings, instruction, and readiness
paths block it as a full-document endpoint. A deployment can roll the web
client back without reverting the database because old readers ignore the
added tables, columns, and indexes.
Schema rollback is backup restoration, not destructive down migration: stop
writes, restore the pre-migration project database, and restart the prior
binary. Remove compatibility reads only after endpoint telemetry shows no
legacy UI callers and backfill verification confirms action-summary counts and
non-placeholder definition IDs for retained runs.

Flow expansion run details are deliberately split from run summaries. The
previous-runs view reads `list-flow-runs` with SQL `limit`/`offset`
pagination, optional Flow/status filtering, case-insensitive run/Flow ID search, and summary-only rows. Updated, started, duration, action-count, and status sorts are allowlisted SQL expressions with explicit ascending/descending direction and a run-ID tie-breaker, so equal-sort pages remain stable. Page sizes are clamped to 1-100 and count/filter/sort are applied before `limit`/`offset`; the in-memory fallback preserves the same semantics. With `onePerFlow` the list holds one run for each Flow, the first in the asked order, and `page.total` counts Flows; the choice is made in the same query (a `row_number()` window over each Flow's runs), so a client that shows every Flow's newest run reads it in pages of Flows, never one call per Flow. A selected row then
uses `get-flow-run-detail` to hydrate exactly one detail document. Adaptation
history follows the same pattern with `list-flow-adaptations` and
`get-flow-adaptation`; when project storage is enabled, Flow/subflow filters
are applied in SQLite before rows are returned to the service.

Run detail stores compact action-attempt and recovery-attempt records for the
runtime debug UI. The normal UI requests compact run detail with no embedded
actions, then uses `list-flow-run-actions` for 1-100 scalar SQL rows at a time.
The selected action's JSON and evidence are loaded separately. Older runs
without the scalar projection are repaired lazily from their ordered runtime
event chunks; file-only installations retain the bounded compatibility path.
Action records preserve order, node/definition IDs, status,
route, timing, comparison status, and small diff metadata. Recovery records
preserve the selected ladder candidate, target edge/node, status, reason, and
candidate metadata. Full runtime session traces may still exist for deep
debugging, but previous-run lists and first run-log renders must not hydrate
the full trace.

Runtime run detail also carries compact adaptive metrics in metadata: LLM call
count, token/cost totals, recovery attempts, adaptation application count,
durable behavior-change signal, and deterministic success after adaptation.
A run the model was asked about also carries `metadata.llmGate`. It holds the
run ledger's totals in `costAccounting` and one record per provider call in
`providerCalls`, with `providerCallsOmitted` counting any past the 250-record
limit. Each record holds identifiers, codes, and numbers only: the call's task
kind, stage and prompt version, its validation result, the usage the provider
reported, and what the ledger charged
([Iterating adaptations and their bounds](../automation-studio.md#iterating-adaptations-and-their-bounds)).
If a run detail file is missing after a partial write, the service rebuilds and
re-saves it from the durable runtime session record before returning it. Every
run-detail save is serialized per run and merged onto the detail already
stored (`framework/automation-service/service/summaries/run/detail-merge.ts`). The incoming detail
wins for each key it carries. A stored key it does not carry is kept, unless it
is one the session projection or the stores recompute. Collections merge by
record ID. So a detail rebuilt from the bare session never removes what the
recovery annotation recorded, such as `llmGate`, the adaptation context, or
patch attempts. When the typed store is in use the legacy run index is always
empty, and only a session with no stored detail at all is rebuilt; an index
that is present but unreadable is an error, not a reason to rebuild.
Runtime runs accept idempotency keys so duplicate callers receive the same run
record, and adaptive execution allows only one active adaptive run per project.
The service's `cancelRuntimeSession` aborts an in-process executor signal when available
and marks queued/running sessions cancelled in durable storage (its `cancel-runtime-session`
endpoint was removed in t1114: a person stops a run through the FluxNode API).

A run left `running` by a process that is gone is ended the first time the
service reads that project's runs (`framework/automation-service/service/runtime-session/orphaned-run-sweep.ts`).
Only a run that started before this process did, and that no live executor of
this service owns, is touched: a run this process started is never swept,
because the same process losing track of something is not evidence that the
process running it ended. The session ends `interrupted`, which is terminal
and neither a failure nor a success (`framework/automation-service/service/runtime-session/terminal-status.ts`),
so no reader that ends, lists, repairs, reruns or promotes runs takes it for
either, with `metadata.interruption = { state: "interrupted",
reason: "process_ended", at, sessionStatus: "running", lastingAct: "unknown",
lastNodeId? }`, and the run detail carries the same `metadata.interruption`.
A parked (`waiting`) run is durable by design and is not swept.

An action result that arrives after Core stopped waiting for its command is
kept on the run detail as `metadata.lateActionResults`, at most 20, oldest
first out (`framework/automation-service/service/runtime-session/late-action-result.ts`): the
command, how Core had ended it (`timed_out`, `uncertain`, `closed` or
`settled`), the status the client reported and Core's reading of it, whether it
was interrupted, the effect and failure code when the client's record states
them, and times. No message, payload or target is kept. It is written under
the run's session lock and merged like every other detail key.

A run that repaired a true failure in place (state-aware recovery plan, C6
step 8) keeps one receipt per fix it overlaid, and one per incident it asked
about and got no fix for, as `metadata.inRunRepairs`
(`framework/automation-service/service/runtime-adaptation/context.ts`): `repairId`, `incidentId`,
the failing `nodeId` and `framePath`, the `unit`, `outcome` (`overlaid` or
`none` with a closed `code` and a plain-words `reason`), for a fix its `kind`,
`adaptationId`, `changeProposalId` and promotion `approvalDecision`, and what
the run's in-run repairs had `spent` against the run's cost ceiling. Each fix's
adaptation id is also in the detail's `adaptationIds`, and the judged end
writes how it was settled onto its receipt
(`framework/automation-service/service/runtime-adaptation/judged-promotion.ts`). No page data, run
value or model text is kept.

LLM harness invocations are persisted as run interventions. Each intervention
stores the prompt version, provider/model metadata, instruction IDs, compact
context summary, structured response, validation result, usage/cost summary,
and reason for invocation. The intervention is evidence; it does not directly
mutate canonical Flow, router, subflow, instruction, or adaptation documents.
Durable changes still pass through change proposals, adaptation records, and
their validators.

Live patch tests are also evidence-first. Patch execution runs against cloned
Flow state and records validation results in adaptation candidates. Successful
temporary fixes may create validated adaptations and, for structural fixes,
change proposal candidates. Failed patches are stored as rejected adaptations
or run evidence so reviewers can inspect what was tried without promoting it.

Adaptation summaries support status-filtered pagination so inbox tabs do not
hydrate detail documents. Review actions update the adaptation document and
summary index together. Application records live in adaptation metadata with
the applied patches, actor/reason when available, and a reversible marker.
Revert changes the adaptation lifecycle to `reverted`; it does not require
manual Flow JSON edits.

With project storage, adaptations live in the typed `adaptations` table
(`framework/persistence/automation/project/adaptation-store.ts`), and review tries that store first.
`applyApprovedAdaptation` requires the caller's promotion gates as
`promotionGates` and refuses to apply without a pass, recording a
`policy_blocked` audit event; a stale base records `stale_base`, and a failed
apply records `apply_failed`
([the gates](../automation-studio.md#llm-assisted-deterministic-automation)
are described with adaptations). An apply is one graph patch. It writes each
changed node's whole parameter map and stamps the node with the adaptation ID.
The inverse patch stored as the `rollback` artifact restores both exactly, so a
revert removes the stamp too. An action-target repair is written where the node
reads its target: `parameterValues.target` for a native node, and
`parameterValues.parameters.target` for a recorded step, whose
`builtin.policy.action` node dispatches only its `parameters` payload. The
store's `listAdaptationsPage` can filter by `failureSignature` and
`confidenceTier` in SQL.

`export-flow-run-audit` returns the selected run detail, compact intervention
summaries, referenced adaptation records, patch evidence, mutation
before/after/rollback evidence, and retention signals. Raw prompts are not
part of the export by default; compact context summaries, prompt versions,
provider metadata, validation results, and redacted action/state metadata are
the durable audit trail.

Training mode state is audit metadata on Flow settings and run detail. Runs can
record the active mode and derived behavior so later review explains why LLM
intervention, recovery, adaptation creation, proposal approval, or promotion
was allowed. Stability metrics, uncertainty summaries, budget decisions, and
frozen scopes are derived summaries; they should be stored as compact settings
or run metadata rather than hidden provider memory.

Adaptations may point at subflows and recovery edits, but structural patch
kinds that create or edit subflows, routers, or recovery paths require an
existing `ChangeProposal` link before the adaptation document is accepted by
the service. Adaptation records are therefore audit events and proposal
references, not a side channel for direct Flow rewrites.

Project-file reads return cloned documents through the service boundary.
Callers should modify a document by loading it, creating the next version or
edited artifact, and writing it back explicitly. This matters because
recordings are evidence, while normalized timelines, learned models, policies,
and runtime training data are derived artifacts.

The state and recording framework now includes:

- `AutomationInMemoryStateStore` for reads, writes, snapshots, restore, diff,
  schema registration, and subscriptions.
- `diffStateSnapshots` and `applyStateDeltas` for consistent change detection
  and replay.
- `buildSignalRegistryFromSchemas` and `discoverSignalDefinitions` so state
  schemas and observed snapshots become visual signal definitions.
- factual state element descriptors for text, static IDs, internal IDs,
  selectors, labels, statuses, routes, URLs, visibility, enabled flags, counts,
  positions, bounds, collections, JSON, and unknown values. Importing
  repositories describe what a state path is; FluxIQ infers whether it matters
  by correlating it with recorded actions.
- recording helpers for create, append timeline entry, append checkpoint,
  append delta, append note, and finalize.
- `ConservativeTimelineNormalizer`, which preserves raw timeline entries while
  deriving state deltas from checkpoints and linking normalized entries back to
  raw evidence.

The Automation Studio API exposes these as first-class framework endpoints:
`list-recordings`, `get-recording`, `create-recording`, `update-recording`,
`delete-recording`, `append-recording-entry`, `append-recording-note`,
`append-recording-marker`, `finalize-recording`,
`get-recording-entry-state`, `get-state-snapshot`,
`repair-recording-state-index`, `normalize-recording`,
`create-normalization-review`, `get-proposal`, `list-pipeline-artifacts`,
`mine-recording-evidence`, `propose-policy-from-model`,
`approve-policy-proposal`, `create-recording-flow-proposals`,
`generate-recording-proposal`, `delete-proposal`,
`review-recording-flow-proposal`, `inspect-legacy-retirement`,
`record-legacy-retirement-evidence`, `export-legacy-project`,
`verify-legacy-backup`, `seal-legacy-writes`,
`list-legacy-retirement-audit`, `plan-flow-migration-rollback`,
`rollback-flow-migration`, `inspect-state-diff`, and
`list-signal-registries`. Flow expansion reads are exposed through
`list-flow-subflows`, `get-flow-subflow`, `list-flow-instructions`,
`get-flow-instruction-set`, `list-flow-change-proposals`,
`get-flow-change-proposal`, `list-flow-runs`, `get-flow-run-detail`,
`list-flow-adaptations`, `get-flow-adaptation`,
`get-flow-router-summary`, `list-flow-router-routes`,
`list-flow-router-target-references`,
and `export-flow-run-audit`.
The legacy `get-flow-router` read is retained for runtime/mutation
compatibility and is not an ordinary browser data source.
Flow Settings persists the DeepSeek provider, the chosen model from Core's configured set (`deepseek-flash` by default), opaque llmSecretKeyId, and bounded llmExecutionSettings containing input/output/total token limits, max calls (stored and read by nothing since t1056: no count of calls ends a build), timeout, max estimated cost, and retry count. The same execution object is projected into the SQL-backed Flow settings llm.execution detail and restored into the editable form. The settings endpoint validates the immutable 50,000-token hard ceiling, a call limit from one through the 64-call backstop, and the zero-retry policy before the canonical Flow save. llmSecretKeyId is an opaque reference to an encrypted record owned by the global Secret Keys program; Automation Studio never persists, requests, or renders the decrypted value. Settings discovery uses only metadata returned by secret-keys/snapshot and filters it by enabled state, provider, and global/Flow scope. Canonical settings saves also persist typed Flow interface ports, code-source publication pins, execution timeout/concurrency/domain grants, and nested training recovery budgets. Recovery-budget defaults are framework-owned (1 retry per action, 2 recovery attempts per subflow, and 2 reroutes per run); metadata overrides are merged per field and passed into graph execution. Flow Settings also persists `flowSizeSettings.maxNodesPerSubflow` in Flow metadata, the most nodes one Subflow may hold (default 100, whole number 1 through 1,000); `update-flow-settings` refuses a value outside that range naming the setting, and because the SQL settings row has no column for it the settings endpoints return it beside the row (see `llm-flow-bootstrap.md`, Flow Size). Visual Flow dependencies remain graph-derived from Call Flow nodes instead of duplicated settings state. Interactive Settings writes are sparse for framework-owned defaults: default-valued controlled keys are removed from Flow metadata and executionDefaults, while unrelated metadata and execution grants are retained. This makes reset-to-default durable and keeps effective-source labels truthful for both new and historically materialized defaults.

Instruction summaries are synchronized to flow.instructions SQLite records with an explicit summary migration version. List reads filter and page compact title/scope/status/requirement/priority metadata in SQL; instruction bodies remain in JSON detail and are loaded only by ID. Unsaved instruction edits are non-canonical recovery records in browser storage, keyed by project, Flow, and instruction ID (or new). Writes are debounced, successful saves and explicit discards remove the record, and restoration always requires a user action.
Canonical Flow publication is exposed through `publish-flow`,
`list-flow-publications`, `deprecate-flow-publication`, and
`inspect-flow-dependencies`. Compatibility endpoints for learned task models
and replay results remain available for non-UI/runtime work.

### Which endpoints need a confirmation

A confirmation guards **destruction, not authorship**. Creating or editing
user content is authorized by the caller's permission alone, so an unattended
loop can build and edit Flows with nobody at the keyboard; removing persisted
user data, or taking an irreversible action outside FluxIQ, additionally needs
the person's confirmation. By default that is a press grant, not a PIN (user
rule, 2026-11-03: no PIN on normal actions, never in the middle of a Flow; at
most a PIN for a dangerous action the first time a person does it).

A **press grant** is one use, lasts 60 seconds, and is bound to the session,
the person, the endpoint and the exact payload (`PressGrantStore`,
`packages/fluxiq/src/programs/_shared/press-grant/`). Only the person's own press
mints one: `identity-access/mint-press-grant` from the panel, or, for the panel
assistant, when the person's own words clearly asked for the action or they
pressed Allow on its card. The assistant cannot mint one for itself, and a grant
never stands in for a PIN: a person who turned a PIN on still gives it.

The rule is declared, not remembered. Every registration passes a required
`classification` to `GlobalProgramApiRegistry.register()`
(`packages/fluxiq/src/programs/_shared/api.ts`), so a new endpoint cannot reach
the wire unclassified — omitting the field is a compile error. `registry.call()`
enforces it in one place, immediately after the permission check and before the
handler runs (`confirmDestructiveCall`); no handler takes a PIN of its own.

| Classification | What it means | What the registry adds |
| --- | --- | --- |
| `read` | Persists nothing. | Nothing. |
| `authoring` | Creates or edits user content, or withdraws access without removing persisted data. | Nothing. |
| `destructive` | Removes persisted user data, or acts irreversibly outside FluxIQ. | A press grant, or the person's PIN if they turned one on. |
| `program-gated` | The owning program runs its own, stronger check inside the handler — password, PIN and authenticator code, or a time-boxed grant. | Nothing, so that one regime stays the single rule. |
| `destructive-ungated` | Destructive, and nothing checks a credential. A declared gap, listed below. | Nothing. |

The thirteen `destructive` endpoints are `delete-flow`, `delete-flow-subflow`,
`delete-flow-map-route-group`, `delete-project`, `delete-project-category`,
`delete-project-artifact`, `delete-proposal`, `delete-recording`,
`delete-recordings`, `delete-run-datasets`, `rollback-flow-migration`,
`seal-legacy-writes`, and `execute-client-action`. The last two are the
irreversible cases rather than deletions: sealing legacy writes removes a
capability permanently, and executing a client action clicks, types, or submits
in the operator's real browser. The exact list is pinned by
`packages/fluxiq/src/programs/tests/endpoint-classification.test.ts`, so moving
an endpoint in or out of it fails a named test rather than passing silently.

A gated endpoint needs a caller that obtains the confirmation. In the panel the
person's press of the action mints the grant and the call carries it as
`pressGrant`; a person who turned a PIN on is asked for it instead and the call
carries `authorizationPin`. A caller that posts a `destructive` endpoint with
neither gets a plain refusal ("Press Allow to confirm this." or, for a person
with a PIN, `PIN is required for this action`) and the handler never runs, so a
missing confirmation shows up as a refused action rather than an unguarded
deletion. A grant that was already used, ran out, or was for something else is
refused the same way.

Three deletions are deliberately **not** gated, because they are how a Flow is
edited rather than removed: `delete-flow-map-route` and the delete action of
`mutate-flow-map-route` remove one routing rule inside a Flow, and
`delete-reusable-llm-context` / `clear-reusable-llm-context-scope` remove
derived, regenerable cache records. `archive-flow-subflow` remains the soft
alternative a loop should prefer to `delete-flow-subflow`.

#### The workspace hierarchy is filing, not data

`save-project-hierarchy`, `put-project-hierarchy-node`, and
`delete-project-hierarchy-node` are `authoring`, although two of them carry the
word *delete* and one honours a `deletedHierarchyIds` array. The reason is in
what they write. All three touch `customHierarchyNodes` and
`deletedHierarchyIds` and nothing else
(`AutomationStudioService.deleteProjectHierarchyNode`): removing a node drops
the folder record and cascades to its descendant folders, and no Flow,
recording, project, or dataset is touched. The operator's work survives the
delete and simply becomes unfiled. What is destroyed is organization, not data,
so the rule at the top of this section does not reach it.

Two further things make `authoring` the correct label here rather than a
convenient one:

- `delete-project-hierarchy-node` is an **autosave** path.
  `apps/web/src/features/automation-studio/hierarchy/useHierarchyPersistence.ts`
  posts it while the operator drags items around the workspace, so gating it
  would put a confirmation in the middle of ordinary editing. A prompt that
  appears during routine work trains people to answer it reflexively, which
  weakens it everywhere it actually matters — including in front of the
  thirteen endpoints above.
- Gating the bulk `save-project-hierarchy` while leaving the granular delete
  open would be a **bypass**, because the granular path can remove the same
  nodes one at a time. The two move together in either direction, so they move
  together here.

Deleting a *project*, a *category*, an *artifact*, or a *recording* remains
`destructive`: those endpoints remove the content itself, not its place in the
tree.

Revocation is authoring, not destruction. `revoke-session`, `lock-vault`, and
`revoke-client-trust` withdraw access without removing persisted data, and
putting a prompt in front of them would slow the one action that cuts off a
compromised session or a compromised paired browser.

Proposal-generation endpoints — normalization, evidence mining, policy proposal
creation, and recording Flow proposal creation — write derived inert artifacts.
They require the caller's `flows.write` permission and are `authoring`.

### Declared gaps

None of the program endpoints is `destructive-ungated` any more (t809).
`database-manager/run-migration` (runs or reverses a storage migration) and
`deployment-sync/sync` and `deployment-sync/rollback` (perform and reverse a
deployment) are `destructive`: the registry asks for the confirmation described
above. The web route must stamp `authSessionId`, which the grant is bound to: `withProgramAuthSession` (`packages/fluxiq/src/server/program-route/program-route.ts`, re-exported by `apps/web/src/lib/program-route.ts`)
stamps it for `automation-studio`, `identity-access`, `database-manager`, and
`secret-keys`, and must also list `deployment-sync`.

Seven write paths sit outside the program API entirely and are therefore
outside `registry.call()`, so no classification covers them. They need a gate of
their own:

| Route | Guard today | Writes |
| --- | --- | --- |
| `POST /api/framework/setup` (`migrate`) | permission only | Migrates the whole storage backend and reloads the instance |
| `POST /api/framework/setup` (`rollback-migration`) | permission only | Reverses that migration |
| `POST /api/framework/setup` (`setup`) | permission only | Initializes storage |
| `POST /api/client-gateway/approve-pairing` | `runtime.control` | Grants a browser client trust — the granting direction of `revoke-client-trust` |
| `POST /api/client-gateway/dismiss-pairing` | `runtime.control` | Dismisses a pairing request |
| `PUT .../state-assets/[projectId]/[sha256]` | `programs.write` **or** a gateway bearer token, held to the project the session is recording and to its pairing's bound domain | Uploads a binary state asset with no operator session |
| `POST /api/auth/login` | rate limiting | Session and attempt trackers (by design) |

The recommendation is to route the three `framework/setup` actions and
`approve-pairing` through the same PIN check the registry applies, or to move
them behind the program API so the classification covers them. Until then they
remain the widest ungated write surface in the product.

Neither a PIN nor a press grant can be produced by a cold process. A PIN
verifies only against a credential unlocked in the current process by a password
sign-in, and no PIN verifier is persisted; a grant exists only in memory and
only a signed-in person's own press mints one. That is the mechanical reason
`destructive` is the boundary an unattended loop cannot cross on its own.

Publication snapshots are stored with the Flow document and project Flow files.
Each snapshot holds the immutable interface, dependency digests,
publisher/changelog metadata, and lifecycle status. Deprecation changes the
current publication lifecycle without rewriting the published snapshot.

Legacy Task/Routine write endpoints are deprecated compatibility surfaces.
Their responses include either `legacy.compatibility_write` or
`legacy.write_locked` plus `replacement: "canonical-flow-api"`. New recording
policy approvals write canonical Flows and retain policy and recording
provenance in Flow metadata; they no longer create new Task artifacts.

Project retirement state, digest-verified source backups, and append-only audit
events live beneath `projects/{projectId}/migration/`. Schema `0.2` is an
explicit write gate, not a deletion migration. Legacy reads and catalog adapters
remain available after sealing. Migration rollback is allowed only for unchanged
draft canonical copies whose ledger provenance and backup digest still match.

The proposal UI is the user-facing surface for generated policy/Flow proposals. It
shows the source recording, proposal status, generated time, summary counts,
and an embedded graph editor that uses the same React Flow node renderer as
the Flow editor through a small embeddable graph API. Policy proposals may
include a proposal-local node palette. Mapper-generated recording Flow
proposals are also rendered as proposed action nodes instead of a separate
text-only review surface. In proposal-review mode, existing/locked graph
content can be shown differently from proposed nodes, while proposal edits are
cached in workspace preferences until the user applies or saves. Selecting a
proposed node publishes its action, parameter, confirmation, observation, and
evidence details to the global inspector. Proposal actions apply the current
edited policy proposal to the last open valid canonical Flow, save it as a new
Flow, regenerate it from the recording, process it with an LLM, or approve a
mapper-generated recording proposal into a Flow or reviewed node definition.

When a recording is finalized from the timeline, the web UI stops at the raw
recording boundary and refreshes the timeline. Proposal creation is explicit:
the `Generate Proposal` action opens the Proposal Generator workspace view.
That view currently runs direct deterministic generation from importer
mappers/mining. Selecting the LLM-assisted option records that it was requested
but not invoked; the persisted proposal remains honestly classified as direct
and contains no fabricated provider/model provenance. A production provider
generation path will become a distinct branch rather than relabeling this
deterministic result. When a proposal
is written, Automation Studio opens the proposal review view and highlights the
generated proposal in the left hierarchy. This does not approve or apply the
proposal.

Recording Flow proposal generation treats action and domain-event entries as
the primary mapper inputs. High-frequency `client.state_snapshot` and
`client.state_update` observations remain raw recording context for State View,
timeline inspection, normalization review summaries, and state-before/after
correlation, but they are not surfaced to importer recording mappers as
independent top-level observations. This keeps one click from becoming many
duplicate action/evidence candidates.

Recording Flow candidates carry explicit action identity. `actionEntryId`
points to the raw recording action/domain event that produced the candidate.
`sourceObservationIds` and `evidence` may include supporting state snapshots,
confirmation observations, or other context, but those support references must
not replace the candidate's action identity. Proposal review, approved Flow
node metadata, and State View opening use `actionEntryId` for action-adjacent
state lookup. If an importer mapper emits a candidate while processing a
supporting observation, Core resolves the candidate's `actionEntryId` from the
referenced indexed action entry before copying the proposal state link; the
observation entry remains provenance only.

Pipeline artifact listing is a read path, not a validation/mutation path.
`list-pipeline-artifacts` reads the project pipeline index and artifact
documents without revalidating every recording Flow proposal against currently
registered mapper/output definitions. Callers that need proposal health checks
must request explicit recording Flow proposal revalidation in service code or
use a dedicated validation/review operation. This keeps project refresh and the
left hierarchy from doing mapper scans and canonical Flow scans just to display
recordings, proposals, and flows.

When project object storage is enabled, full `client.state_snapshot` payloads
are moved out of timeline entries before storage. The recording observation
keeps `payload.stateRef`, `payload.snapshotId` when available, and metadata such
as the snapshot digest/size; the JSON `StateSnapshot` itself is stored as a
recording-owned project object. `get-recording` hydrates those refs back into
`payload.state` for UI surfaces that explicitly open the full recording.

Each object-store-backed recording also writes
`recordings/{recordingId}/index.json`. This recording-local index contains
lightweight entry, action, state, and proposal references. Action entries keep
`stateAtActionId`; state entries keep `stateRef`, optional `screenshotRef`, and
visual coordinate-space metadata. New dehydrated snapshot entries also retain
the original `stateSnapshotTimestamp` so queued timeline append time cannot
replace capture time. State View opens use
`get-recording-entry-state` or `get-state-snapshot` to resolve one explicit
state snapshot from this index. Timeline entry opens use the entry's direct
state link when it exists; otherwise Core resolves the latest indexed state
snapshot at or before that entry's timestamp/sequence. This lets arbitrary
recording events, notes, markers, and domain observations open the state the
bot had most recently seen at that point. If no prior indexed state exists, the
UI reports the missing link and can call `repair-recording-state-index` only
after explicit user confirmation and authorization; normal State View opening
does not scan timelines or fall back to the first/nearest state in the browser.

Recording index repair and open-state index refresh rebuild action-state links
from the hydrated recording when necessary, so object-stored snapshots can
contribute their real `StateSnapshot.timestamp`. During rebuild, Core recomputes
the closest action-adjacent state by capture/event timestamp; a prior/current
snapshot only beats a later snapshot when both are equally close. This prevents
stale prior-state links from surviving after proposal regeneration or page
refresh.

Recording Flow proposal candidates and generated proposal nodes copy the
indexed `ProposalNodeStateLink` from the recording index. `actionEntryId`
remains the action identity; `stateSnapshotId`, `stateRef`, and optional
`screenshotRef` are state navigation/provenance fields. Evidence arrays are
supporting context and must not override the indexed action/state link.
Likewise, `sourceObservationIds` are support/provenance context only; the web
proposal adapter must not promote them into `timelineEntryId` or
`actionEntryId` for State View navigation. State selections also keep their
selected proposal node id so the State View model can bind the exact node
context while rendering the exact indexed state snapshot. When proposal node
metadata already contains `stateSnapshotId`, the web open-state request is a
snapshot-id request; it does not also route through the action timeline entry.

State View treats an exact `sourceId`, `stateSnapshotId`, or resolved
`timelineEntryId` request as strict. For timeline entries without direct state
links, the service first resolves an exact state snapshot by the "latest state
at or before this entry" rule. If that resolved indexed source is not available
yet, the view shows a missing-state message instead of rendering the first
observed source in the recording. This prevents asynchronous open-state
requests from flashing or settling on the first recording snapshot.

Each generation request creates a new proposal attempt unless the caller
explicitly supplies `replaceProposalId`. Replacement deletes only the selected
target after the new proposal has been successfully written. Proposal attempts
are persisted under the source recording's derived artifact folder:

```text
recordings/sessions/{recordingId}/derived/proposals/{proposalId}/proposal.json
recordings/sessions/{recordingId}/derived/proposals/{proposalId}/flow.json
```

The pipeline index stores every active proposal attempt with recording
ownership and status. Proposals retain generation mode, optional user title,
instructions/constraints, mapper or LLM metadata, mapper/package versions,
observation IDs, evidence links, output/parameter data, confirmation
expectations, confidence, and review decision. They are not executable before
approval. Approval writes either provenance-bearing policy action nodes to a
selected Flow or reviewed node definitions; raw evidence is never edited.
Deleting a proposal removes its artifact documents and derived proposal folder
without deleting the source recording. Deleting a recording deletes its session
folder, derived evidence, and recording-owned proposals.

Object pruning includes refs from live recording indexes before deleting
unreferenced project objects. This keeps shared/live screenshots and state JSON
safe while allowing deleted recording-owned objects to be removed without
filesystem-wide guessing.

When a connected client stops a recording, the client gateway finalizes the
recording in the framework service. The web UI detects the
active-recording-to-stopped transition from gateway snapshots, refreshes the
final timeline automatically, and leaves proposal creation to the explicit
Proposal Generator action.

Timeline clips open reconstructed state directly. A timeline clip can be
double-clicked to open the State View for that recording entry, using the
entry-specific observed source when available and adjacent observed state when
the entry itself is an action. Internal artifact layers such as facts,
observations, correlations, and claims remain storage/framework concepts; the
user-facing UI explains them through the State View, proposal review, and the
global inspector rather than through a separate timeline evidence window.

The internal evidence/task pipeline has three stages, followed by an optional
importer mapper stage for reviewed Flow/node candidates:

- Normalize prepares the raw recording as a normalized timeline and writes
  normalization detail artifacts with raw-to-normalized mappings, derived
  entries, explicit wait clips from recorded monotonic gaps, and normalizer
  issues.
- Mine Evidence creates windows around action/domain events and extracts
  facts, observations, state-action correlations, and claims from normalized
  timeline entries. Facts are observed timeline events or state changes.
  Observations are domain-shaped descriptions of those facts. Correlations
  capture which factual state elements were present before an action or changed
  after it. Claims are interpretations such as action effects, candidate
  conditions, waits, and transitions; confidence belongs on these claims
  because they are the inferred layer.
- Propose Task converts mined evidence into a draft `PolicyGraph` plus a
  `PolicyGraphPatch` without mutating the active task until the user approves
  it. Proposed nodes are centered on recorded actions or domain events, while
  supporting effect and condition claims are attached as evidence for those
  steps. This prevents one repeated state-effect signal from becoming many
  duplicate task steps. Supporting claims link back to observations, facts, and
  normalized/raw recording entries. The current path does not train a model;
  any learned-model artifact is an internal compatibility representation rather
  than a user-facing pipeline stage.

Replay/validate is not part of the recording pipeline. It belongs in a later
runtime view where runs, simulations, validations, and execution traces can be
shown independently from recording-derived task authoring.

## Canonical Mode And Runtime Summary Migrations

Flow settings migration `0014_canonical_intervention_mode` adds the nullable
canonical mode and a version column without destructively rewriting legacy
rows. Existing rows retain version `0`; reads map legacy training/adaptation
fields to `fully_adaptive`, `manual_approval`, or `no_llm_intervention`, and the
next settings write stores version `1`. Migration execution is transactional,
so a failed statement leaves neither columns nor a migration-ledger entry.

Runtime migration `0015_runtime_summary_envelope` adds `summary_json` to
`runtime_runs`. Indexed scalar columns remain authoritative for bounded SQL
paging and sorting, while the compact envelope retains token usage,
intervention summaries, and summary metadata. Legacy rows receive `{}` and
continue to hydrate from their scalar columns. Run-detail event reconstruction
uses the newest summary envelope, deduplicates domain events by stable event
identity, and falls back to the compatibility file when a typed write stopped
before producing a summary event. Whenever a detail is normalized for
persistence, its summary collection counts are refreshed from the detail's
authoritative collections; `adaptationCount` is the number of unique
`adaptationIds`, including adaptations created as manual-review proposals.

## Adaptation Matching Migration

Project migration `0020_adaptation_matching_columns`
(`framework/persistence/automation/project/schema/adaptation-matching.ts`) adds three typed columns to
`adaptations`, so a change can be matched to the failure it answers without
reading its JSON detail:

| Column | Values | Derived from |
| --- | --- | --- |
| `failure_signature` | 1 to 512 characters, or null | `metadata.failureSignature`, which live patches write, otherwise the change origin's signature (never an `instruction` origin's). A value the column cannot hold is left null rather than failing the write. |
| `confidence_tier` | `unverified`, `provisional`, `established` | The saved validation results and risk, decided on every write and never copied from a stored tier. |
| `origin_entry_point` | `instruction`, `run_failure`, `edge_case`, or null | The change origin, read only through its strict parser. |

Every write this store makes recomputes all three from the saved record, so
they cannot drift from it. The migration also adds an index on
`(flow_id, failure_signature, updated_at_ms desc, adaptation_id desc)`, and a
partial index over rows whose tier is null. Every column is nullable with no
default, and the migration rewrites no row. Every store write sets a tier, so
a null tier marks a row written before the migration. Opening the adaptation
store maps those rows in batches of 200 through the partial index. A row whose
saved detail no longer parses maps to no signature, no entry point, and
`unverified`. The migration runner applies only the migrations a build knows,
and the 0.5.0 store names its insert columns and maps rows by column name. So
an older build keeps working on a migrated database. A row it inserts is mapped
on the next open. A row it updates keeps the columns it had until this store
writes that row again.

Domain scope is part of the document identity. Raw recordings read it from the
recording environment; derived artifacts carry it in metadata until richer
project/task ownership records exist.

## Opted-in canonical owner infrastructure

The canonical SQLite factory accepts an optional `canonicalRouting` with fixed
server-owned `projectRootDir` and `projectDatabaseRootDir` (the former must be
the latter's `projects` child). Default legacy behavior remains available until
durable routing mode or a binding exists. The mode check and legacy mutation
share one global transaction, including for objects opened before opt-in.
Flow/publication bindings, permanent tombstones, bounded claims and effect
receipts share the existing canonical `global.sqlite`; canonical documents
retain their IDs, physical tables and `data.document` envelopes. Replacement
`put` cannot allocate an unbound ID. No public allocation, seeding or adoption
API is provided; actual creator, SQL/file/repair/policy/lifecycle writers and
accepted-generation readers remain integration prerequisites.

The internal coordinator commits a global claim before an original-project
guard claim, then commits canonical effect and owner revision together. Project
completion and global completion are separate. Partial joins remain unresolved
and block a coordinated global-before-project capture fence. Deferred own-operation
effects remain pending; joining an existing whole Flow save/publish/delete
operation is not implemented. This fence is infrastructure, not an accepted
snapshot or production authority. Reconciliation reads actual participant
receipts and never reconstructs a lost pending completion capability.

Project existence uses actual catalogue and manifest through existing-only
reads, without migration or fallback. File observations are repeated and do
not establish atomic lifecycle stability. SQLite existing-only reads support
rollback-journal databases and refuse WAL headers before opening: the node
SQLite readonly open was observed creating WAL/SHM sidecars. Normal WAL
catalogue integration is therefore held; immutable/copy substitutes are not
used. Custom/memory repositories, old process drain, offline legacy seeding and
recovery remain unsupported for this infrastructure.

The internal whole-writer foundation adds focused real project creation and
empty visual orchestration Flow creation/save owners. It binds the actual
SQLite factory bundle and unchanged member references to fixed server roots;
shaped/custom bundles cannot establish provenance. The current host continues
to select canonical memory by default. These helpers do not activate service
routing, seed existing IDs, or protect unsupported writers.

Whole records use the closed `fluxiq.canonical-whole.v1` discriminant in the
existing operation table. A generated project reservation or an existing
original lifecycle claim commits before the project guard claim and every
catalogue/file/SQL effect. In the normal layout, catalogue and manifest rows
in the actual `.fluxiq/global.sqlite` share the same private authoritative
transaction as lifecycle admission. Project SQL remains in the actual
artifacts root's `projects/<id>/project.sqlite`; it is a second participant.
File catalogue effects remain cooperative and can fail after a physical
write. Either participant alone cannot certify completion.

The owning methods derive five project or seven Flow effects. SQL metadata
and feed mutations require a private live-parent, single-use capability bound
to exact physical DB, original project, entity, kind and frozen input digest.
Their receipts commit in the same project transaction as the effect. The
effect transaction checks bounded Guard history bytes in SQL before reading
records, then reuses the Guard records validator for the exact actual admitted
request, claim, predecessor, mutation joins, pending state and current head.
The combined legacy/capture history is at most 4096 entries, each stored JSON
at most 8 KiB and aggregate Guard observations at most 8 MiB. Corrupt or
oversize parent history refuses before a physical metadata or feed mutation.
The
parent rereads these receipts and the sealed global receipt, then requires
actual project completion before changing global lifecycle to active.
Counterfeit, reused, wrong-owner and closed-parent privileges refuse. Missing
privilege refuses a persisted routed project marker; legacy absent-mode
semantics remain compatible. Partial failure or process death preserves the
pending claims; no timeout, callback success, replay or caller assertion
releases them.

Requests are bounded to 8 KiB, aggregate receipts to 16 KiB, individual JSON
observations to 4 MiB, and the catalogue pair to 8 MiB. Required effect lists
contain at most 16 entries. Missing catalogue table/index refuses and retains
an already-admitted claim; production first-installation freshness proof is
not implemented. Graphs, publication/delete, hierarchy/policy/instruction
writers, custom/raw access, repair-capable reads, old-worker drain, offline
adoption and accepted-generation/pinned readers remain outside this first
partition. Service activation requires explicit before-first-effect refusals
for every unsupported entry as well as the actual constructor integration.
