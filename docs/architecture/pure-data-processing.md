# Pure Data Processing

The public `fluxiq/components/automation` entry exports portable expression and
record-processing operations from `components/automation/data/processing`.
They consume `ProcessingRecord` values containing JSON data and lineage, plus
an explicit processing context. Framework pipeline services delegate their pure
operations to this layer and retain their existing imports and error identities.
Callback transforms, external dataset or Flow reads, map-to-Flow and sinks stay
in the service layer.

`executePureDataStep` validates an operation and admits only its pure variants.
It supports filter, expression transform, dedupe, sort, explicit limit,
aggregate, validate, supplied-input join, JSON selection, array expansion and
regex extraction. This dispatcher does not schedule a graph or authorize source
access. The separate canonical result-data graph integration must supply those
boundaries before model tools can offer a saved processing graph.

`json_select` takes a `path` of own-key, array-index, each-child or descendants
segments. It emits parent-preserving matches with optional JSON pointers;
missing produces no match and null remains a value. Descendants includes the
current value in depth-first order. `expand` evaluates an expression to an array
and emits every item with its parent, including primitive and null items.
Non-array expansion fails explicitly. Both operations preserve source values.

`regex` evaluates text and extracts first or all non-overlapping matches using
the pinned pure-JavaScript `re2js` dependency. Flags are unique `i`, `m` and `s`;
offsets use UTF-16 positions. Results distinguish no match, an unmatched capture
and an empty capture. Unsupported patterns fail without a native-regex fallback.
The built public component entry is bundled and executed without Node globals
by its owning browser-import test.

Source JSON validation, equality and canonicalization are iterative. They reject
cycles and unreadable/non-JSON values without imposing a source-depth bound.
Shared acyclic objects and own prototype-named keys remain valid data. Derivation
retains all contributor pointers and carried lineage. Authored program syntax
limits remain distinct from source data: no implicit row, text, match, depth or
contributor truncation is introduced. Explicit processing operations select
derived output while original capture retention remains separately owned.

The same iterative JSON serializer supports full-value diagnostics and event
frames. Canonical output sorts keys; wire output preserves insertion order and
omits optional undefined object members. Accessors, cycles and other non-JSON
values fail explicitly rather than becoming shortened source data.

That serializer is one resumable walker (`record-sets/json/walk.ts`,
`automationStudioRecordJsonWalker`). Its memory is the open container chain,
not every pending sibling, and `position()` returns an opaque point that shares
that immutable chain, so a consumer can stop between any two fragments and
resume later without re-encoding what it already emitted.
`automationStudioRecordJsonFragments` is a thin loop over it and yields exactly
the fragments it always did (a test keeps a frozen copy of the earlier generator
as a byte-identity oracle, legacy digest formatting included). Two options exist
for presentation only: `read: "frozen-own-data"` reads own data descriptors of
frozen plain containers (`automationStudioRecordJsonOwnData`) and refuses
accessors, inherited prototypes and mutable containers without invoking them;
`leafUnits` encodes a long string or key in pieces cut at code points whose
concatenation equals `JSON.stringify` of the whole, so no huge leaf is ever
encoded whole. The token-bounded model view built on it is described in
[Model Presentation](model-presentation.md).
