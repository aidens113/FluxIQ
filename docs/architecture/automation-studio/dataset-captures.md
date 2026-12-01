# Dataset Source Captures

[Back to canonical persistence](persistence.md)

[Result data graphs](result-data-graphs.md) consume verified private originals
and compute separate processed answers through the canonical engine.

Source captures preserve an immutable stream of original records independently
of typed answer datasets. Contracts live in
`packages/contracts/src/dataset-captures`; the project-local store lives in
`packages/fluxiq/src/framework/persistence/automation/project/dataset-captures`.
These are neutral storage APIs. Source interpretation and source coverage belong
to the importing domain.

## Contract and integrity

`@fluxiq/contracts/records` exports the `AutomationStudioDatasetCapture*`
contracts. Their types are also available from `fluxiq/automation`.
`AutomationStudioDatasetCaptureWriter` exposes `begin`, `append`, `finish` and
`fail`. Beginning a read creates a new `{ version: 1, captureId, datasetId }`;
an existing derived dataset does not identify or overwrite that read.

Each part carries zero-based `sequence`, `recordIndex` and `partIndex`,
`finalPart`, canonical `bytesBase64` and its SHA-256 `digest`. A large record
spans parts, including arbitrary UTF-8 byte boundaries. The store treats those
bytes as opaque and does not parse a whole record or reconstruct the domain's
JSON hierarchy. It derives completed record counts from contiguous final-part
markers. Identical retransmissions are idempotent; different bytes or framing
under the same sequence refuse.

Finalization streams the persisted parts and verifies their hashes, framing,
record/byte/chunk totals and concatenated-stream SHA-256 before publishing an
immutable receipt. Claimed totals cannot replace the counts actually stored.
There is no total record, byte, row-size or JSON-depth truncation policy.
SQL packaging and reads use bounded groups of parts; they do not accumulate a
whole capture. Invalid integrity or unavailable storage fails explicitly.

## Ownership and reads

`AutomationStudioProjectDatasetCaptureStore.open({ pool, projectId, scope })`
binds the trusted service's `{ sessionId, runId?, nodeId?, attemptId? }` scope.
Source requests cannot choose that binding. Its writes and reads require the
original owner scope.

A later repair or data-processing run can use
`AutomationStudioProjectDatasetCaptureReader.open({ pool, projectId })`.
This is a separate read-only capability across that project's source captures;
the service must authorize the project before opening it. It adds no write
authority. Neither capability can read captures from another project's database.
These persistence APIs rely on the service's existing IAM boundary.

`getReceipt(captureId)` reports retained counts and status.
`chunks({ captureId, afterSequence? })` streams all committed parts in order,
with no total truncation; the cursor is the last acknowledged sequence and
defaults to `-1`. An active writer's stream reads the committed snapshot rather
than waiting for future appends.

## Lifecycle and coverage

Migration `0042_dataset_captures` adds capture metadata and ordered parts to the
owning project's `project.sqlite`. Derived answer replacement, filtering,
dedupe, publication retirement and batch discard do not delete originals.
Run deletion removes that run's captures and their parts. Captures without a
run remain until project deletion; existing project directory removal removes
their database too.

An active or interrupted writer reads as `incomplete` with `capture.writing`.
Opening another lease does not abort it. After the trusted owner confirms its
scope was abandoned, `recoverIncomplete({ confirmedAbandoned: true })` marks
unfinished writes `incomplete` with `capture.abandoned`. The store does not
establish process death itself. Explicit failure preserves earlier committed
parts, and an append transaction that fails does not acknowledge its new data.
There is no pretend-durable memory fallback.

A finalized stream can be `complete` or `incomplete`; the latter requires
generic issue codes. Receipts also carry exclusion counts/reasons and support
`failed` and `legacy_unknown`. Existing typed datasets have no reconstructable
originals, and this migration does not fabricate captures for them.

Byte integrity proves what was retained, not that a source was fully available
or that its records satisfy a domain schema. Producers must enforce sensitivity
and policy exclusions before sending bytes, distinguish targeted/loaded scope
from unavailable data, and report gaps honestly. Neither a verified digest nor
a shortened model preview establishes source completeness.

## Authenticated review pages

An authenticated panel client can call
`POST /api/programs/automation-studio/get-dataset-capture-page?domainId=<domain>`
with `{projectId,captureId,cursor?,expectedRunId?}`. This uses the existing
panel session cookie and program registry. No paired-bearer allowlist exception
is added. The registry requires `programs.read` on the project's dataset/capture
child resource; the handler verifies the project's domain before opening
storage. The endpoint is hidden from assistant tools, and the registry also
refuses an explicit assistant invocation.

`AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage` and
`DatasetCapturePageRequest` are public through `fluxiq/api-contracts`.
Readback types, `parseAutomationStudioDatasetCaptureReadbackPage` and
`automationStudioDatasetCaptureReceiptsEqual` are public through
`@fluxiq/contracts/records`. The parser uses own data descriptors and rejects
unknown fields/accessors without invoking getters. Receipt equality ignores
object key order only; array order and values remain exact.

Each response contains the committed receipt, opaque source/schema identity,
storage timestamps and the actual stored owner. `owner.runId:null` truthfully
identifies a source not bound to a run, including exploration captures. An
optional `expectedRunId` is checked against storage, never used as an access
grant. Runtime session identifiers, credentials and write grants remain private.
The generic cookie route's injected `authSessionId` is discarded before strict
capture request validation and supplies no capture authority.

`fragments` retain the original chunk's capture id, sequence, record/part indexes,
final-part marker and SHA-256. `byteOffset` and `chunkByteCount` describe decoded
bytes; `bytesBase64` is the canonical base64 of the exact slice. A fragment may
split a UTF-8 code point. SQL substrings use four-character base64 boundaries,
so a huge stored chunk does not need to be buffered to serve a page. Zero-byte
parts are retained and advance their sequence. There is no row, value, depth,
total byte or total page cap.

The complete encoded RPC response, including metadata and cursor, is bounded
to 256 KiB. Metadata that cannot fit fails explicitly rather than being clipped.
Each page opens and closes its project reader lease, including on failure or
cancellation; callers retain no iterator or database lease between RPCs.

Opaque HMAC cursors bind the authorized project, capture identity, committed
head fingerprint and next sequence/byte position. One service-held readback
collaborator creates one random in-memory key; separate calls reuse it.
Restarting that service explicitly expires old cursors (`capture.cursor_expired`),
requiring a deliberate restart from the first page. Changed writing snapshots
fail `capture.snapshot_changed`. Malformed, foreign or out-of-range positions
also refuse; no cursor silently restarts or skips data.

Review consumers compare each page's receipt to the original, require contiguous
sequence/offset and record/part framing, hash every complete chunk and the
concatenated original byte stream, and compare byte/chunk/completed-record
totals with the receipt at exhaustion. They decode UTF-8 across complete
records, never independently per fragment. `page.exhausted:true` means all
committed bytes in that snapshot were returned. Writing, incomplete and failed
receipts keep their state; an unfinished record or absent final digest is not
fabricated into a complete source. Domain coverage remains separate from byte
integrity. This API enables review; it does not claim live real-site acceptance.

## Source inventory checkpoints

`POST /api/programs/automation-studio/list-dataset-captures?domainId=<domain>`
discovers actual stored capture metadata, including hierarchy originals,
logical records, independent exploration sources and writing/failed captures.
It uses `programs.read` on the project, the same domain assertion and explicit
assistant denial. The request is
`{projectId,afterCheckpoint?,runId?,cursor?}`. Omitting `runId` includes every
stored scope; null selects independent sources and a string filters that
actual stored run. Filters never grant authority or relabel an owner.

`DatasetCaptureInventoryRequest` and
`AUTOMATION_STUDIO_ENDPOINTS.listDatasetCaptures` are available through
`fluxiq/api-contracts`. `AutomationStudioDatasetCaptureInventoryPage`,
`AutomationStudioDatasetCaptureReadbackCapture` and the strict
`parseAutomationStudioDatasetCaptureInventoryPage` are available through
`@fluxiq/contracts/records`. Inventory responses contain
`{captures,checkpoint,page:{nextCursor,exhausted}}`; each capture is the same
metadata shape returned by byte readback. They contain no original bytes.

A review client can retain the signed project checkpoint from a call before
an attempt, then request inventory with `afterCheckpoint` after that attempt.
The checkpoint marks the whole project fence even if the client has not yet
exhausted older metadata pages. Every page in the new fenced inventory returns
the same upper checkpoint. Continuations repeat the exact run-filter presence
and value; the lower checkpoint may be repeated or inherited from the cursor.

Ordering follows private stored positions, never timestamps. Each fence hashes
the ordered capture ids and their immutable stored owner, creation and source
identity in bounded SQL groups. Reusing a fence verifies that prefix; deletion,
recreation, position reuse or reordering expires it explicitly. A VACUUM that
leaves ordered identities unchanged preserves it; renumbering/reordering does
not. Ordinary writing progress and new heads above the fence preserve earlier
membership. Inventory snapshot membership is checked again on each page.
This costs metadata work proportional to retained heads times inventory pages;
it never scans original source bytes or buffers the full inventory.

Inventory cursors bind project, actual-run filter, lower and upper fences,
membership and next position. Byte-page cursors, inventory cursors and
checkpoints use distinct authenticated kinds/versions with the same service
key; they cannot substitute for one another. HMAC authenticates these opaque
protocol tokens and does not encrypt them. Their payload carries only generic
positions, public ids and digests; private owner/source fields are hashed,
never encoded. Restart expiry remains explicit.

There is no total head/page cap. The complete encoded response, including
checkpoint/cursor metadata, stays within 256 KiB and oversized metadata fails
instead of clipping. Head receipts are their current committed values at that
page. Inventory exhaustion proves fenced membership was listed, not that every
source was complete or supported the answer. Review must read and verify each
relevant original and explicitly account for failed/incomplete or obsolete
reads. Public run detail is not an inventory substitute: its action summaries
intentionally omit raw attempt outputs and their capture references.

## Portable hashing and integration

Browser producers import `createAutomationStudioDatasetCaptureDigest` from
`@fluxiq/contracts/dataset-capture-digest` (a separate entry, so
`@fluxiq/contracts/records` stays free of package dependencies). Call
`update(Uint8Array)` for each part, then
`digestHex()` for the final stream digest. It uses exact `@noble/hashes` 2.4.0
and keeps incremental hash state rather than concatenating the source.
The portable digest entry has been bundled for a browser platform; the helper
is not runtime-re-exported through the Node-side `fluxiq/automation` entry.

Command-bound transport, source producers, execution/result-feed binding,
private complete-source computation and metadata-only raw model projection
are integrated. Computation, replay and loop inputs use complete originals;
infrastructure defaults cannot retain or process only the first 1,000 or
10,000 rows. Deliberate read selection and processed-answer limits remain
separate from immutable sources. Domain hierarchy interpretation remains in
the importing domain. Further generic graph authoring has its own Core
acceptance gate; real-site review and live browser acceptance require their
own evidence.
