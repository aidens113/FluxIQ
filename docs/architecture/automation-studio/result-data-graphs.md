# Result Data Graphs

[Dataset source captures](dataset-captures.md) retain the complete safe originals.
A result data graph computes a separate answer through the canonical automation
engine. Source loading and answer publication belong to the authorized host.
The pure run receives immutable, already verified data and a closed declaration.

## Public declaration and state

The Node entry `fluxiq/automation` exports the following foundation APIs and their
named types:

- `parseResultDataGraphV1` reads the closed versioned syntax.
- `validateResultDataGraphV1` parses and admits the entire graph without resolving
  sources or executing nodes. Hosts use this for edits and action-run preflight.
- `resultDataGraphDigest` hashes normalized declaration JSON, or normalized null.
- `parseResultDataGraphStateV1` verifies the digest and whole graph admission.
- `reviseResultDataGraphState` applies an optimistic edit or clear.
- `createResultDataGraphSource` seals an explicit ordered source occurrence set.
- `runAutomationStudioResultDataGraph` runs the admitted declaration.
- `automationStudioResultDataGraphData` reads or inherits previously issued
  complete private output.

The reusable syntax is:

```ts
type ResultDataGraphV1 = {
  version: 1;
  graph: ExecutableGraph;
  sources: Record<string, { stepKey: string; outputId: string }>;
  output: { nodeId: string; portId: string };
};
type ResultDataGraphStateV1 = {
  version: 1;
  revision: number;
  digest: string;
  value: ResultDataGraphV1 | null;
};
```

The parser permits declaration fields only. Host project/owner scope, source
receipts and arbitrary node metadata cannot enter this syntax. The digest
contains authored program literals, with no resolved source rows or caller
inputs. A matching digest alone does not establish admitted state.

Only absent state represents initial revision zero. Every accepted edit and
clear increments a positive safe integer revision. Clearing retains a held-null
state and its null digest. Recreating identical content therefore cannot revive
an old expected revision. Overflow and stale revisions refuse. Invalid edits or
digest-valid forbidden graphs cannot replace the held state. Validated graphs
and issued states are copied and iteratively frozen; evidence aliases cannot
change semantics under an unchanged revision/digest.

## Whole-graph admission and canonical execution

Admission pins actual registered implementations and descriptor shapes for
Start, End, Branch and these version1.0.0 nodes:

| Definition | Parameters | Data inputs | Data output |
| --- | --- | --- | --- |
| `builtin.data.result-source` | `source` | none | `records` |
| `builtin.data.result-step` | `step` | `records`, optional `right` | `records` |
| `builtin.data.result-expression` | `expression` | `records` | `value` |

Each node also has canonical control ports. Control edges target `in`; Start
leaves through `next`, ordinary operations through `success`, and Branch through
`true` or `false`. Records and join-right edges are separate data edges. A join's
`with.step` must match its actual right producer. An expression's `value` may
feed Branch's boolean condition. Expressions see logical rows under `records`
and explicit caller inputs through the existing expression vocabulary.

Every node, including unreachable nodes, is checked before source resolution.
Admission validates closed parameters, versions, data/control ports, producer
dominance, a control DAG and termination. Timestamp emission, generic state
interpolation, actions, native/importer/code callbacks, external joins,
callback transforms, map-to-Flow, sinks and subflow calls are refused. Purity
annotations provide no admission authority. Pure steps reuse the existing
processing kernels, including JSON select/expand, regex, transform, filter,
sort, dedupe, aggregate, join and explicit limit.

The runner calls `runAutomationStudioGraph`; it creates no second scheduler.
The canonical attempt seam rechecks the actual implementation and prepared
parameters, calls that admitted function with its original receiver, and checks
returned outputs/effects before dispatch. The run receives no effect dispatcher,
native/composite executor, host runtime, repair/model callback or capture
collector. Extra run options are rejected. Canonical retry, cancellation and
explicit execution budgets remain in force. A budget failure withholds output
without truncating source data.

## Ordered source occurrences and deliberate selection

`resolveSource(binding, { sourceId, signal? })` is a trusted host function. It
must bind the stable saved step/output to this invocation's intended actual
occurrences, using authorized project/command provenance. Model capture IDs or
a valid same-project receipt alone cannot establish that association.

```ts
createResultDataGraphSource({
  binding: { stepKey, outputId },
  occurrences: [{ occurrenceId, read, schema? }, /* execution order */]
});
```

The sequence is required even for one read. An executed zero-row capture is one
valid occurrence. Missing/empty sequences, duplicate occurrence IDs and
unissued/serialized read carriers refuse. The factory retains complete immutable
original logical records, verified receipts, sealed read selection and optional
validated schema. Each occurrence's dedupe/sort/limit selection applies once to
originals before ordered concatenation. It is separate from graph operators.
Selection needing schema refuses without that schema. Originals, duplicates
across occurrences and all distinct receipt lineage remain retained. No last
read, retry, place or aggregate dedupe is invented.

The read-selection schema controls comparator interpretation and explicit field
handling. It does not project columns: safe undeclared fields remain available
for private computation. Only explicitly excluded fields are removed from the
selected alias; unsupported encryption refuses. The original source stays
immutable. Answer column projection belongs to a separately authored operation.

Source summaries carry occurrenceCount, aggregate original/selected counts and
ordered per-occurrence IDs/counts/lineage. A source snapshot hash includes ordered
occurrences, receipts, selection, schema, caller inputs and reference time. Run
results bind that snapshot with the graph digest and revision. The host supplies
the intended deterministic reference time; omitted referenceNow is epoch zero.
It must establish equivalence to read-selection semantics before selecting this
route. Failed or legacy-unknown contributing captures refuse; incomplete source
coverage remains visibly incomplete even if derived records finalized fully.

## Collecting actual action-read occurrences

`AutomationStudioGraphExecutionOptions.sourceCaptured` is an optional awaited
host hook. `AutomationStudioSourceCapturedEvent` reports each capture-bearing or
required dispatch, including source-only and failed captures:

```ts
{
  occurrenceId, invocationId?, nodeId, attemptId,
  callFlowAttemptPath, effectOrdinal, status, source, read,
  outputs: [{ outputId, resultPath?, sourcePath?, state }],
  schema?
}
```

occurrenceId is a host-issued run namespace plus monotonic sequence. Its private
WeakMap is keyed by the existing invocation run holder, shared across nested
frames and whole-child retries. Direct standalone execution uses its actual
options object. invocationId identifies the actual frame. Attempt labels and
call paths can repeat on whole-child retries, so their tuple is insufficient for
deduplication or replacement policy. The host retains both the occurrence
identity and the enclosing attempt/frame outcome.

read is a frozen empty carrier inheriting verified private data only. It exposes
no enumerable payload, outputs or raw rows. Failed unverifiable/unreceipted
commands carry no issued read authority. A verified capture may remain available
when later dispatch or typed storage fails; source coverage and action outcome
are separate facts. Schema comes only from reparsed actual effect.recordOutput.

Outputs use actual declared port IDs and the existing result-path mapping with
same-capture exact provenance. sourcePath is an escaped JSON Pointer into
logical records **after that occurrence's sealed read selection**. A root binds
`/records`; scalar `records.0.value` binds `/records/0/value`, including null,
zero and false. Unsupported mappings are unavailable. Original positions and
selected alias positions must not be confused. The factory still exposes full
original logical records plus selection: a later resolver must explicitly
support scalar/subfield projection or refuse that binding.

Events are prepared during binding/capture and published after required command
receipt/consume accounting and output merge, before later effects. A receipted
required act whose typed storage failed (or whose answer has no handled status)
is never consumed: its event is still published, then the attempt throws
`executor.required_result_unhandled` with the receipt open, so the run stays
latched and cannot reach the next node. Collector
failure stops later effects with fixed `source_capture.collection_failed`
metadata, preserving earlier receipts/acts and any stronger primary failure.
Callback error text is never copied. Missing required answers produce failed
events. Output merging follows actual property precedence, preserving exact
provenance and clearing it for explicit unrelated equal-value overwrites.

## Private output, traces and host integration

Success JSON contains status, revision, graph digest, source snapshot, counts,
lineage and a saved marker trace. Complete output is obtained privately:

```ts
automationStudioResultDataGraphData.of(result)?.output;
// { kind: "records", records: readonly ProcessingRecord[] }
// or { kind: "value", value: JsonValue }
```

Private data also retains source capabilities and conservative lineage. It is
immutable and has a sealed processed presentation stage. An output's empty
Symbol token survives object-spread wrappers or explicit inherit; JSON and structuredClone
cannot preserve or forge authority. Invalid inheritance clears old authority.
After restart, hosts reauthorize durable receipt refs and rerun the declaration.

Ordinary traces contain source/computed markers at actual proven paths.
Unrelated equal scalars retain their meaning; secret withholding keeps its
precedence. Kernel failures expose stable codes and saved marker traces, retain
source receipts and return no executed/raw output. Source counts establish
coverage metadata, never answer correctness by themselves.

The model edit/inspect tools, draft persistence and saved runtime publication
are separate integration work. Their host must collect complete intended
occurrences, define failed-attempt replacement explicitly, preflight before
external actions, invalidate stale proof after edits, and use one active result
facet for keep/end/completion. A failed or stale active graph cannot fall back
to a legacy answer. Held-null state retains its revision while legacy semantics
are active. Graph changes invalidate whole-Flow proof.

Publication must preserve the private output kind. Records contain data/lineage;
value may be scalar, null or nested JSON and needs an explicit value answer
encoding rather than an empty table. Full computation and user publication stay
complete. Completion/judge/model consumers use screened, token-budgeted processed
presentation, independently of computation and read selection.
