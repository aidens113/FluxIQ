# Dataset Source Captures

[Back to canonical persistence](persistence.md)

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

## Portable hashing and pending integration

Browser producers import `createAutomationStudioDatasetCaptureDigest` from
`@fluxiq/contracts/records`. Call `update(Uint8Array)` for each part, then
`digestHex()` for the final stream digest. It uses exact `@noble/hashes` 2.4.0
and keeps incremental hash state rather than concatenating the source.
The portable records entry has been bundled for a browser platform; the helper
is not runtime-re-exported through the Node-side `fluxiq/automation` entry.

The durable foundation is implemented. Command-bound transport, source
producers, execution/result-feed binding, processed-data graph integration and
model receipt projection are still pending. Existing reads do not acquire
complete retention merely because this store exists. Computation, replay and
loop inputs must consume complete originals; infrastructure defaults that keep
only the first 1,000 or 10,000 rows must not constrain them. Intentional user
filters, order and output limits apply to the derived answer. Model-only
samples may be shortened and must disclose what was shown.
