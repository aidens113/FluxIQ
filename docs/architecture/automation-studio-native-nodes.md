# Automation Studio Native and Code Nodes

Native and Code Nodes provide an opaque custom-logic boundary without turning
the Flow editor into a generic code graph. Each remains one typed node with
declared ports, parameters, source identity, permissions, timeout,
cancellation, logs, errors, and editor metadata.

## Trust model

The initial implementation is **trusted-local Node.js**. It is explicitly not
a sandbox. FluxIQ never imports implementation code based on a palette manifest
or scans arbitrary node directories. A host constructs an
`AutomationStudioNativeNodeRuntime` and explicitly registers a manifest plus a
matching implementation bundle.

Package ID and semantic version must match exactly. Unsupported SDK versions,
duplicate packages, invalid extension identities/versions, undeclared
implementations, and missing node, mapper, resolver, or comparator
implementations are rejected before activation. Node instances retain an exact
definition-version pin; execution fails visibly when the bound package does not
provide it. Updating an active package requires a new host runtime so an
in-flight run cannot silently change implementation.

Permission and capability grants provide least-privilege authorization and
traceable denials. They do not contain hostile code; trusted modules could
still directly use Node.js globals or captured host objects. Untrusted and
marketplace code remains disabled until real process or VM isolation exists.

## Runtime boundary

Implementations receive only declared input ports, immutable parameters, a
cooperative `AbortSignal`, a read-only grant summary, the common element
matcher, registered target resolver access through `resolveTarget`, and a
logger. Runtime checks permissions, runtime capabilities, network
destinations, secret handles, filesystem roots, process access, and
child-process access first.

The default timeout is 30 seconds and a node may declare `metadata.timeoutMs`.
Timeout and cancellation abort the cooperative signal and return a traceable
failure. They cannot forcibly terminate trusted-local code that ignores the
signal. Outputs outside declared ports fail validation. Logs are capped and
redact credential-like keys before entering execution traces.

## Importer SDK

`AutomationStudioImporterSdkManifest` declares package/domain identity, native
and Code Nodes, recording mappers, target resolvers, comparators, custom
schemas, and editor metadata. `AutomationStudioImporterImplementationBundle`
binds implementation functions separately. Manifests are safe for compiler and
editor surfaces; implementation functions remain host-only. The bundle also
carries the domain's readings of its own fields: [runtime ownership](./runtime-ownership.md#hooks-on-the-implementation-bundle)
lists each hook, who calls it and what happens with none.

Definitions are filtered to the active project scope before reaching the node
palette. Domain nodes cannot appear globally or in another domain. Code-owned
Flow compilation uses the same bound registry, making missing or out-of-scope
definitions compile errors.

## Inspector parameters and state binding

Importer and custom output-node definitions declare Inspector fields through
their `parameters` array. The Flow editor carries each definition's parameter
schema into the global Inspector and persists the edited values in the node's
`parameterValues`; these values are part of the Flow document and are saved
with the project rather than by an Inspector-local save operation.

A declared parameter exposes one value-source selector by default: `Manual
value` or `State value`. An importer may set `allowStateBinding: false` for a
strictly literal-only field. Both sources feed the same parameter ID and
implementations continue to read the final value from their normal
`parameters` object. State mode stores a `$state` binding containing the
registered signal path and the last manual value as a fallback. At execution,
FluxIQ resolves that path from run inputs, variables, prior graph outputs, or a
`StateSnapshot` supplied under `inputs.state`, before calling built-in, native,
or composite implementations. A missing path uses the retained manual fallback;
without a fallback the node fails with the unresolved path in its trace.

For example, an importing repository can declare:

```ts
{
  id: "message",
  label: "Message",
  valueType: "string",
  required: true
}
```

The saved node value remains a literal such as `"hello"` in Manual mode. In
State mode the same field is represented as
`{ $state: { path: "app.currentMessage", fallback: "hello" } }`; the custom
implementation still receives only the resolved string at
`context.parameters.message`.

### Bindings below the top level

A binding is resolved wherever it sits in a parameter value, not only at the
top of `parameterValues`. A node that carries a payload puts every one of its
real values one level down — `builtin.policy.action` holds the selected
output's arguments in its `parameters` object, and a recording-derived node is
materialized that way — so a binding at `parameters.text` is resolved exactly
as one at `text` is. The rules that make this safe:

- **The fail-closed rule holds at depth.** An unresolved path with no fallback
  is reported in `missingPaths` and the key is left out of the object that
  held it, so the node fails naming the path instead of dispatching with a
  value it never obtained. Every unresolved binding is reported, so a path
  bound twice appears twice.
- **Positions in an array are preserved.** Bindings inside array elements are
  resolved, but an unresolved element keeps its place rather than renumbering
  the elements after it; the node fails on the reported path regardless.
- **A resolved value is never walked again.** What state supplies is a value,
  so data that happens to be binding-shaped cannot name a further path to
  read.
- **A subtree that resolved nothing is handed back unchanged**, by identity,
  so resolution never rewrites a payload it did not change.
- **Descent is bounded** at 16 levels, with a cycle guard, so a pathological
  or self-referential value costs bounded time. A binding deeper than the
  bound is left as it is rather than resolved.

`allowStateBinding: false` is enforced at every depth, not only where the
parameter value *is* a binding: Flow bootstrap validation walks a literal-only
parameter's value and raises `bootstrap.invalid_state_binding` at the path of
the first binding it finds inside it. A binding that names nothing is rejected
the same way wherever it sits. The walk reaches deeper than resolution does, so
validation never stops short of what execution will honour, and it uses the
resolver's own predicate — a value carrying `$state` alongside other keys is a
binding to both, because it is one to the resolver.

### A resolved value never reaches the persisted trace

A binding is a request for a value the Flow document deliberately does not
carry, so the resolved value belongs in the executor's memory and on the
dispatch path, and nowhere else. Resolving below the top level is what made
that a real risk: `builtin.policy.action` copies its whole payload into a
`policy.output.dispatch` effect, an attempt copies a result's effects verbatim,
and the run's trace is persisted whole.

`runAutomationStudioGraph` therefore withholds, from the trace it returns,
every value the run resolved out of state and every input the run was given. It
is the one place a run trace is produced, and what it returns is what the
runtime service persists.

- **Safety is proved, not declared.** A value is treated as authored — and so
  safe to persist, because the document already holds it — only when it is
  identical to the value the document carries at the same position. Everything
  else is withheld: a changed value, a key the document does not have, a
  subtree that cannot be lined up against the document. Nothing marks a value
  as sensitive, so nothing can forget to.
- **Every resolved value, not the ones Core guesses are secret.** Core cannot
  tell a credential from a cart count, and the namespace that means "secret" is
  a domain's convention, so a value a binding supplied is withheld whatever it
  holds.
- **The run's own inputs are covered before the first node runs.** The
  withholding is seeded by resolving each node's declared bindings against the
  run's inputs and variables, so a supplied value is withheld from the trace's
  `values` and from every attempt's `inputs` even when the run fails before the
  bound node executes.
- **Every run input is withheld where the trace saves it, read or not.** The
  trace's `values` and each attempt's `inputs` are seeded from the run's inputs,
  so an entry that still holds the value the caller supplied reads `[withheld]`
  under its key; strings and numbers become the marker, and booleans and null
  stay. This is by position, not by value: a value the run computed that equals
  an input, such as `5 + 0`, is kept. The cost is a known gap: an input no
  binding reads, copied by a node into an output under another key, is not
  withheld at that copy.
- **The trace keeps its shape.** A withheld value is replaced in place by the
  `AUTOMATION_STUDIO_WITHHELD_VALUE` constant — `[withheld]` — rather than
  removed, and inside prose it is replaced where it sits, so
  `Could not type [withheld] into #password.` still says what failed. Ids,
  statuses, routes, and timestamps are never rewritten: replacing a `status`
  that happened to equal a resolved value would corrupt the artifact for every
  reader while protecting nothing.
- **One text rule.** Inside prose, the framework runtime's
  `fluxiqRuntimeTextWithholding` does the replacing, as it does for the command
  attempt saved for the same dispatch. Every stretch a withheld text covers
  becomes one marker, so a value that contains or overlaps another is replaced
  whole and leaves no fragment, and a marker already written is never rewritten.
- **A Call Flow child's withheld values stay withheld in its parent.** The Call
  Flow attempt keeps the child's saved trace. The parent executes with the
  child's real outputs, so the parent's saved trace also withholds every value
  the child withheld by value, wherever one reaches it: an output, or a bound
  failure message.
- **Execution is untouched.** The dispatched effect, the live `values` map, and
  the inputs handed to the host for its state snapshots all carry the real
  value; a run that resolved nothing and was given no inputs gets its own trace
  back by identity. Execution that goes on from a finished run reads real values
  too: a Call Flow parent builds its outputs from the trace its child executed,
  and a live-patch rerun is seeded from the failed attempt as the run executed
  it. `runAutomationStudioGraph`'s optional `onExecutedTrace` hands such a caller
  that trace beside the saved one, for executing with only.

## Output safety

Importer action nodes must declare a fixed or enumerated `outputAction`
contract. Their `policy.output.dispatch` effects are validated and then passed
to the existing IO dispatcher, including registered-output verification and
optional confirmation inputs.

When an output payload contains a canonical element target, the IO dispatcher
normalizes it and runs the shared matcher before dispatching. Outputs may
declare `metadata.elementTarget: true` or `metadata.targetKind: "element"` to
require an element fingerprint; dispatch fails visibly when such an output is
called without one. If runtime candidates are supplied, the best candidate and
match diagnostics are written to dispatch metadata and node outputs. Match
confidence thresholds default from output safety level and may be overridden by
`metadata.elementTargetMinConfidence`. Without candidates Core resolves nothing:
it dispatches the fingerprint unscored, applies no threshold, and records
`unresolved_no_candidates` with no `minimumConfidence`, leaving the element to
the output's adapter.

Trusted Code Nodes cannot emit importer output actions. Action-bound input
events remain confirmation observations and never become policy state through
this runtime.

### Values a dispatch hands on through data ports

A dispatched output's answer is kept whole at `outputs.result`, which no port
declares, so a later node cannot read it there. A data output port may declare
`resultPath` (`AutomationNodePort.resultPath`, `components/automation/contracts.ts`): the dotted
path, in the records-path grammar, inside that answer where the port's value
lies. The importer that defines the node sets it on its own port definition;
for example, a web-automation domain's single-value read declares
`{ id: "value", role: "data", resultPath: "result.extracted" }`, because its
dispatcher wraps the client's answer under `result` and the client answers on
`extracted`. Definition validation refuses `resultPath` on an input, on any
output whose role is not `data`, and on a path that does not parse
(`node.port_invalid_result_path`).

The executor copies the value only after a **successful** dispatch, in the
same merge where a dispatched route is taken
(`engine/automation/node-execution/attempt.ts`, through
`engine/automation/node-execution/result-path-outputs.ts`): for each declared data port with a
`resultPath`, the value found at that path is written to `outputs.<port id>`,
where the run keeps it as `<node id>.<port id>`, so a later step reads it as
`$step.<label>.<port id>` (the plan's `$node.<key>.<port id>`). A failed
dispatch writes nothing. A path that finds nothing writes nothing, so a
binding to the port then fails `executor.parameter.unresolved_state_path`
rather than reading an empty value. A key the dispatch or a record capture
already wrote (`result`, `error`, `records`) is never replaced. The answer
arrives already screened by its domain, so the copy carries nothing the answer
did not, and the persisted trace withholds it as it withholds any value a later
step resolved out of state. A port without `resultPath` behaves as before.

## Element Matching

Recording mappers and native importer implementations share the same
`elementMatcher` context object. The matcher scores an intended element
fingerprint against runtime candidates using weighted signals. Stable and
human-readable signals such as visible text, accessible name, labels, IDs,
test IDs, automation IDs, entity IDs, and state paths carry the most weight.
Structural paths such as selectors, query paths, and XPath still contribute,
but they are not allowed to dominate stronger semantic identity.

The matcher can score explicit candidates supplied by an extension, or derive
candidates from a `StateSnapshot` presentation/state surface. Scores retain
positive and negative contributions so a failed click or generated proposal can
explain which signals matched and which ones drifted. Custom output nodes
should use this matcher before dispatching extension actions that target
elements, and recording mappers should store the strongest fingerprint
available rather than persisting only a selector or XPath. When a recorded
action's parameters name its element in `element`, Core builds the mapped node's
target fingerprint from that element's identity and keeps the parameters' own
locator signals, such as `selector` and `statePath`, where both name one. An
element's `implicitRole` counts as its `role`, and the parameters' own `text` —
the action's argument, typed text for instance — never becomes the target's
`visibleText`.

The normalized fingerprint keeps only the fields
`AutomationStudioElementTargetFingerprint` declares and drops every other key.
One of them, `drawing`, is opaque to Core: a domain's digest of what a control
draws, kept as a single token of at most 64 printable characters without
whitespace (anything else is dropped, never truncated), read from the target or
its `metadata`, and copied onto candidates as well. Core does not score,
compare or count it as an identifying signal; it is carried so a stored or
repaired target keeps the identity its domain saved.

Recording proposal review surfaces this identity as a compact element target
summary. The summary favors visible text, accessible name, label, ID/test ID,
role, and confidence, with selectors shown as supporting detail evidence.

## Recording-derived nodes

Recording mapper implementations use the same explicitly bound package and
version boundary. Their typed results are persisted as
`RecordingFlowProposalArtifact` documents, not executable nodes. Review records
the decision, reviewer/notes when supplied, and an explicit Flow or node
destination.

A mapper is called once for each mapper-visible timeline entry: the recorded
timeline without state checkpoints or client state snapshots and updates. Its
`AutomationStudioRecordingMapperContext` carries `signal`, `elementMatcher`, and
`following`: every mapper-visible entry after this one, in timeline order, in
the same observation shape. `following` is where a mapper reads what an action
led to, such as the navigation a click caused, without Core knowing what either
is. Core builds the observations once for each mapper, so one mapper's changes
to what it was handed never reach another; within one mapper's calls, an
observation in `following` is the object that mapper is later handed for that
entry, and each call's `following` is the rest of the one list, read in place
and never copied. A mapper that needs what follows an entry therefore reads the
list once, at its first call, and finds each later call's place in what it
read: one reading, however long the recording is.

Core gives the event loop a turn between two entries of a pass, so the process
goes on serving its other work while a long recording is mapped, even when the
mapper answers at once. What the mapper is shown is built before the first
entry, so nothing served in a turn changes what the pass reads, and the
proposal is dated from before the first entry, so an entry recorded while the
pass ran makes that proposal stale.

A candidate may carry `expectedState`: what should hold after the action, in
whatever condition shape the host's `expectationEvaluator` reads. Core keeps it
only when it is a plain object with at least one key, stores a clone on the
proposal's `RecordingFlowActionCandidate`, and drops anything else (an array, a
primitive, a class instance, an empty object, or a value that cannot be cloned)
while still proposing the action. Approving the proposal into a Flow writes it into the recorded action
node's `parameterValues.expectedState`, where the
[transition comparison](automation-studio.md#llm-assisted-deterministic-automation)
reads it: once the action succeeds, the host is asked whether the state holds,
and a rejection fails the attempt. Approving the proposal into a node definition
does not carry `expectedState`.

A candidate may also carry `recordOutput`, the records its output returns to
save as a dataset, and `timeoutMs`, the time the recorded action is given.
`recordOutput` has the `AutomationStudioRecordOutput` shape, except that
`recordsPath` may be left out; Core then takes the domain output definition's
`metadata.recordsPath`, and never assumes a path of its own. Core clones the
value, parses it with `parseAutomationStudioRecordOutput`, and stores the parsed
result, its path resolved, on the proposal's `RecordingFlowActionCandidate`.
The parse keeps an optional `process` declaration
([record outputs and run-end processing](#record-outputs-and-run-end-processing))
and refuses a key the contract does not name (`record_output.unknown_key`).
`null` means no record output. Any other value that does not parse rejects the
candidate, and the proposal run reports the reason as a mapping issue. That
includes a record output with no `recordsPath` either way, and one with a field
whose `handling` is `encrypt`. Unlike `expectedState`, nothing is dropped
quietly: a recorded action that ran without its record output would hand the
fields its schema excludes to the node's outputs. `timeoutMs` must be a whole
number of milliseconds above zero, or the candidate is rejected; without it a
recorded action keeps the policy action's 5,000 ms default, which is sent as the
runtime command's timeout.

Approving the proposal into a Flow writes both into the recorded action node's
`parameterValues.recordOutput` and `parameterValues.timeoutMs`. Approving it
into a node definition carries both as well, in the definition's metadata, and a
Flow node naming that definition is materialized with them — except that a value
the node itself holds wins over the definition's.

That order exists for privacy. The record-output editor writes a user's choices
into the node's own `parameterValues`, including marking a column excluded so
its values are never saved to a dataset or exported. Were the definition's
values to replace them, every such edit would be discarded silently when the
node is materialized, which is the failure the record-output contract exists to
prevent. This is safe because nothing seeds `parameterValues` from a parameter's
`defaultValue`, so a node holds a value only where something deliberately wrote
one.

These fields are additive. A mapper that ignores `following` and proposes no
`expectedState`, `recordOutput`, or `timeoutMs` gets the proposal it got before,
and such a candidate becomes the same node as before. A host whose mapper
proposes `expectedState` and that binds an expectation evaluator should expect
those recorded actions to fail wherever the evaluator rejects the state.

### Record outputs and run-end processing

Flow-authoring catalog entries and early validation feedback publish the parser's
supported `process` shapes in both full and condensed help: `derive`, `dedupe.by`,
`where`, `anyOf`, `compare`, `sort`, `limit`, `columns` and `minRows`, with the same
field and value constraints. Unsupported processing keys remain validation errors.

Read-list redesign, stage S1. By default, a node that carries a `recordOutput` stores the
rows its output returns as a batch of a run dataset
(`framework/persistence/automation/project/run-dataset-store.ts`, `appendBatch`). With `writeMode:
"append"`, the default assembly writes, each batch continues after the last
stored row, so every pass of a repeated read -- a new attempt -- adds its rows
to the same dataset in capture order: pass order, then the page's own order.
A retried attempt replaces only its own batch. `replace` clears the dataset
first. `maxRecords` caps one capture, not the dataset. One dataset keeps one
schema for the whole run: a batch carrying a different schema is refused at
capture. Its `process` declaration is the latest batch's: a batch carrying
another one makes it the dataset's and keeps every collected row, and
`setProcess` sets or clears it without storing a row, processing a dataset
already processed again at once from its collected rows (t970; until then a
changed declaration was refused, so a result's processing could not change
within a run without reading its pages again). A model-built Flow's
reads each write a dataset of their own: assembly always gives an extraction
node a `recordOutput`, its id the slug of the step's words then the step's
stable id (`runtime/flow-authoring/bootstrap/authoring/assembled-record-output.ts`,
`record-output.ts`). A Flow that reaches a domain with no `recordOutput`
(recorded or hand-built) keeps whatever dataset the domain derives.

**Intermediate rows.** `recordOutput.purpose` accepts `answer` or
`intermediate`; an omitted purpose retains the durable answer behavior above.
An explicitly intermediate output validates and allowlists its rows with the
same schema and sensitivity rules, and returns them for computation and row
loops, but emits no dataset batch. It cannot clear an existing dataset, even
with the same dataset ID and `writeMode: "replace"`. Invalid or truncated
intermediate rows fail capture rather than silently losing controls. A
nonempty `process` is refused for this purpose: processing finalizes a durable
answer, whereas transient controls must be filtered by their read or computation.

The compiler, saved Flow parameters and parameter editor preserve the explicit
purpose. Intermediate-only output cannot satisfy answer-table requirements.
Its reads, conditions and actions remain verification evidence in current and
reopened runs; only the nonexistent answer batch is absent. The build-test
answer reconstruction follows the same rule. No dataset name, schema shape or
loop usage implies intermediate purpose, and existing stored datasets remain
answers. Older Core versions reject the new field, so contracts and runtime
must be deployed together.

**The answer.** When the graph run ends -- succeeded, failed, cancelled, or
thrown -- and before its result is verified, Core processes every dataset
the run wrote (`runDatasets.processEndedRunDatasets`,
`framework/automation-service/service/datasets/run-datasets.ts`, called from `runtime/service.ts`),
declared or not. Processing is the one pure function
`processAutomationStudioRecordRows` (`@fluxiq/contracts`,
`packages/contracts/src/record-sets/process/`). It applies, in order:

1. `derive` (t970): columns computed on a copy of each row from one stored
   column -- its text, or the first group (else the whole match) of a `pattern`
   in it -- read `as` text, the number it states or the date it states
   (`derive.ts`). A derived column may be filtered, compared, sorted and
   deduplicated by, and is never stored or shown (`columns` naming one is
   `record_output.process_derived_column_shown`);
2. the filters, each of which must hold: `where`, conditions over stored or
   derived columns; `anyOf` (t970; alternatives since t1074), one filter whose
   groups are alternatives: a row passes when every condition of any one group
   holds, so `[[a], [b, c]]` is "a, or else b and c" across columns
   (`any-of.ts`); and `compare` (t970), two columns of a row set against each
   other (`atLeast`, `atMost`, `lessThan`, `greaterThan`, `equals` naming the
   other column), read as numbers or, with `as: "date"`, dates; a side stating
   none fails it whatever `not` says (`field-comparison.ts`);
3. `dedupe`: absent, the whole row is the key -- every stored field, or the
   answer's `columns` when it names them -- compared with layout and case
   ignored, the first row seen kept; `{by: [...]}` narrows the key; `false`
   keeps repeats. A row whose key fields are all empty is never a duplicate;
4. `sort`: at most four keys, each `asc` or `desc`, read `as` `auto`,
   `number`, `date` or `text`;
5. `limit`: 1 to 10,000;
6. `columns`: the stored columns the answer keeps, in order.

`minRows` (default 1) is reported, never a failure. Every field named must be
a stored field of the schema and none an excluded one, or a column `derive`
makes (`parseAutomationStudioRecordProcessing`, issues `record_output.process_*`).
**A filter, sort or dedupe may read a stored column `columns` leaves out**
(t970): processing reads the collected rows, which hold every stored column,
so a mark a read takes only to filter by -- a badge, a sponsored or promoted
label -- is stored and never shown. Until t970 every `where` field had to stay
in `columns` (`record_output.process_where_column_dropped`, no longer produced),
and the judge then found columns nobody asked for. Processing the collected rows
again gives the same answer; an answer whose filters read a column it does not
show is only ever processed again from its collected rows.
The answer is stored beside the collected rows (`run_dataset_answer_rows`),
with the account on `run_datasets.processing_json` and `processed_at_ms`.
From then on every reader reads the answer: dataset pages, export streams,
the run-time result judges' record sets, and the summaries' record counts. A
later append makes the answer stale until the dataset is processed again, and
processing again always starts from the collected rows, which stay as
evidence. Processing never fails a run or replaces its error; a dataset left
unprocessed reads as its collected rows, as every dataset did before.

**What a repair writes.** A run's answer holds the rows of the passes that count,
and nothing unjudged (`service/datasets/run-datasets.ts`, t848):

- **A re-run from the Flow's start** replaces what earlier passes stored: each
  dataset's first batch of the pass starts it over, taking on that batch's schema
  and `process` declaration (`startsOver`), and a dataset the re-run leaves alone
  keeps its rows until the re-run succeeds, when it is removed with a `deleted`
  audit event. So a repaired run's dataset reads as a clean run's would.
- **A patch's trial on a refuted run** stores nothing. Either a re-run follows it,
  or the answer that was judged stands.
- **A patch's trial on a failed step** is held in memory. Its rows join the run,
  ahead of the retry's own, only if a retry takes it up; a trial that failed, or
  one no retry took up, leaves none. For a read's own target override those rows
  are the read's whole answer, since the retry resumes just after it.
- **An in-run repair** removes what the failing unit stored
  (`discardRecordBatches`, by batch key), the attempts it called included, since
  the unit's re-attempt stores under ids of its own. A dropped fix removes what its
  trial stored too. Rows of the run's other steps stay, an earlier loop pass of the
  same step included. A dataset left with no batch is removed, so the fix may store
  another schema under its id.

A saved trace's `$datasetRow` marker from a pass a re-run replaced is never read
back as a row: its ordinal now names a row of the re-run, so it is named by its
place instead (`runtime/result-verification/step-rows.ts`).

**The account** (`AutomationStudioRecordProcessingAccount`, on a dataset
summary's `processing`): `collected` (= `filteredOut` + `duplicates` + `cut`
+ `kept`), `keptNone` when the answer is empty, `belowMinRows` when it fell
short, and `passes`: one entry per batch with its node, its pass number per
node, its rows and its `newRows` (rows that repeat no earlier collected row).

Each `where` condition also accounts for the rows it alone excluded; `anyOf`
(one entry for all its groups, words `any of (a and b; c)`) and each `compare`
do the same on the account's `filters` (t970, t1074),
with its kind, the columns it reads and its words. Its optional
tested-value evidence comes from the same processing evaluation over collected
rows, before answer-column projection. Evidence is screened before it reaches a
judge and is left out of every public dataset and run-detail read; it is not an
assertion the model can author. Older accounts remain valid
without it and retain their previous verification requirements. Duplicate row
labels cannot merge conflicting observations into a measured exclusion.

### The result's own processing (`core.set_result_processing`, t970)

A build used to filter only by acting on the page: a site's filters, or a
read's `where`. Each change to a condition re-read every page, a page filter
the site offered could be missing, slow or not the request's words, and a mark
that showed on a row could not be filtered by once the read had collected it
(run `run-mwojyaub-a76ac16e` spent $5 and never dropped a promoted row its read
had collected). The result's processing is a stage of its own, apart from the
Flow's steps:

- **The tool.** `core.set_result_processing` (`runtime/llm/node-tools/result/`,
  effect `observe`) takes a whole `process` declaration, or `clear: true`. It
  touches no page. Its answer is the declaration as the contract read it
  against the rows the result holds, the counts (read, left out, repeats, cut,
  kept), each filter's words with the rows it alone left out by label, and
  every row kept; a declaration the schema refuses is answered with the
  contract's codes and changes nothing. An answer-first attempt offers it in
  every round beside the domain's tools and answers it itself
  (`service/answer-first/attempt/result-processing.ts`); its calls are never
  draft steps (`runtime/llm/evidence-loop.ts`). A declaration naming no
  `columns` shows the columns the person named, where the request names them
  surely and the rows hold them all.
- **`anyOf` is read as alternatives (t1074).** All 31 recorded declarations
  that used `anyOf` (runs run-mwyn25dg-3ba0b41c, run-mwyg0x66-4d561a42,
  run-mwyfoz8o-507c92f6) wrote one group per way a row qualifies -- a price in
  the site's own currency in one, the site's estimate of a foreign price in
  another -- and the old reading ("every group holds") kept no row or withheld
  the answer. In automatic processing a row is decided by the groups that have
  evidence for it (`readiness/filters.ts`): kept when one group holds, left
  out when every group is known false (one condition known false settles a
  group), and withheld only when no group decides it; the missing evidence then
  names only the undecided groups' values, never a value one group cannot read
  while another decides the row.
- **Binding names a field by its other names (t1074).** A declaration binds an
  exact id, then a unique label, then an alias the framework holds by evidence
  (`bindAutomationStudioRecordProcessing(value, schema, aliases)`,
  `process/binding/bind.ts`), only onto a stored field; the bindings are stamped
  on the declaration. The data stage (`service/answer-first/result-feed/stage.ts`,
  `column-names.ts`) gives two kinds:
  - a renamed read: each key the output read's own `fields` rename (`title` read
    from `link_text`) names its new column, so a held declaration written over
    an earlier read's keys still binds when the result moves to the renamed
    read (run-mwyfx9fs-06a170bf, 0067-0081);
  - the request's columns: where the request names its columns surely, each is
    placed on the stored field that holds it (`automationStudioRecordAskedColumns`,
    `packages/contracts/src/record-sets/asked-columns/`) by name (id or label,
    case, separators and a plural aside), else by its own name read as words in
    at least half the field's shown values and more than in any other field's
    (`9 bids`, `+£5.20 postage`; fields with the same values are one, a tie
    places nothing), else by the declaration's own `columns` order where it
    lists as many columns as the request and every other placing agrees. Nothing
    is guessed: an unplaced column is said so. Only the request's own names and
    the rows' values are compared, so nothing mirrors a site or task.
- **The answer shows the request's names, as a view (t1074).** Each placed field
  is shown under the request's name in the answer's schema, rows and columns
  (`result-feed/asked-view.ts`; a name that is no valid id is written with `_`,
  one that would take another field's id or label is left as it was). The
  stored rows the processing reads are unchanged, and the declaration saved
  with the Flow stays bound to the stored ids, so a replay applies it to the
  rows as read. The tool's answer and the processing readiness messages say the
  placing in ids and the request's names only (run-mwyn25dg-3ba0b41c spent 13
  calls re-reading the list under the asked names after `not_asked_table`).
- **The answer.** The attempt's result feed merges the declaration over the
  output step's own `recordOutput.process`, key by key, and makes the answer
  from the pages' whole rows (`service/answer-first/result-feed/feed.ts`), so
  the completion check, the person and the store's publication all have the
  processed rows.
- **A re-read replaces a list's page at its address (t1074).** Each page of the
  answer stands at its place in its step (`service/answer-first/result/place-order.ts`):
  a place already read is read again, and so is the same spot
  (`result-feed/place-of.ts`). A model's read or a run's pass on the page that
  one record batch of the same step read, the list not moved since, takes that
  batch's spot, so it replaces the saved run's page; two batches on one page (a
  Flow's own in-place paging loop) stay two pages. A page of a list (`listKey`)
  at an address (`where`, query included, so a page reached by its address is
  another address) also removes that list's page at that address from every
  other step (`result/page-set.ts`), places the pager named on both sides
  agreeing. Bigbox run run-mwynbry2-f3c88dc7 had kept a stale cart quantity
  beside two re-runs and then both of two steps' readings of the cart. Exact
  whole-row repeats collapse with no declaration, as before.
- **The judge.** What the processing did goes on `resultEvidence.processing`
  (`AutomationStudioResultEvidenceProcessing`,
  `runtime/result-verification/result-evidence/types.ts`): the declaration, the
  counts, and per filter its words and the rows it alone left out, by label. It
  travels with the publication's stored evidence, so a finished run's judge
  reads it too, and the call itself is on the attempt's trail. The Flow-less
  judge's question says to check each filter against the request and each row
  it left out against the filter: the tool's own proof over a live run's rows
  caught a plausible condition (`name not contains "charging case"`) dropping
  three right rows.
- **Saved and replayed with no call.** A saved Flow is assembled from its saved
  steps every time it runs, so the declaration is written into the record
  output of each step whose pages are the answer before the steps are checked
  and kept (`attempt/draft-save.ts`, `attempt/remember.ts`). A later run applies
  it in the store at its end. For a caller that assembles a draft without
  steps of its own, assembly also takes declarations held on the draft
  (`AutomationStudioFlowDraft.result`, `runtime/flow-authoring/draft/result-processing/`)
  as `resultProcessing` and writes them onto each record output they apply to
  (`runtime/flow-authoring/bootstrap/authoring/result-processing/`): merged over
  the output's own processing, the fields only the declaration reads added to
  the schema, and `columns` defaulting to the columns from before so those
  fields stay hidden.
- **Guidance.** The decision instruction says to read a condition printed on
  each row as a column (a mark or badge included) and filter the rows already
  read with the tool where it is offered, to use a site's filter only when it
  cuts what must be read by a lot, and that rows a later step acts on are still
  narrowed by the read's `where`, which processing never changes.

**Not yet.** The build's test does not process: `buildTest.stores` still
counts every row each pass of a read returned
([the build's test](automation-studio/llm-flow-bootstrap.md#generation-command)
describes it). Stage S3 changes it to report the processed answer and its
account.

Approved recording-derived definitions retain a fixed registered output ID and
are materialized to the built-in policy action at execution. Private definitions
remain in their project; public definitions are visible to projects in the same
global/domain scope. Any active mapper/output/source-input/confirmation-input contract mismatch
invalidates the proposal before palette listing or execution.
