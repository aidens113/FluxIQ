# Model Presentation

`packages/fluxiq/src/runtime/model-presentation/` shows complete processed JSON
to a model in token-bounded pieces and continues by cursor until every byte has
been shown. It is neutral (no environment or web vocabulary) and internal: the
model tools, completion feedback and both judges import the directory; it is not
a package subpath. It computes, captures, stores and publishes nothing, and its
allowance never reaches computation, read selection, storage or publication.

## Interface

`createModelJsonPresenter()` returns:

- `retain(authority, subject)`: host only. `subject` is
  `{ kind: "records", records }` or `{ kind: "value", value }`, the host's own
  reference to complete processed JSON whose every container is frozen (for a
  result data graph, `Object.freeze(output.records.map(r => r.data))`: an array
  of references, not a copy). Returns an opaque `handle`.
- `present(authority, request, { allowanceTokens }, signal?)`: `request` is
  `{ handle, mode?, pointer?, cursor? }` as a model sent it. Modes:
  `structure` (default: node summary plus a page of children with type, member
  count and canonical size), `records` (whole elements of an array while they
  fit; an element too large continues as exact canonical fragments on the same
  cursor chain) and `json` (the node's exact canonical bytes as one JSON
  string). `pointer` is RFC 6901 over own members.
- `release(owner)`: host only; forgets the owner's handles and cursors.

The result is `shown`, `overflow` or `refused`. Each carries `text`, the exact
response for the model, with `encodedBytes`, `asStringBytes` (its size once
embedded as a JSON string literal) and `estimatedTokens`. A shown view reports
`node`, `coverage` (`{ unit, startIndex, endIndexExclusive, total }` in records,
children or canonical UTF-8 bytes), `complete` and `next`.

## Authority

`authority` is `{ owner, generation }`, two host-minted objects compared by
identity. The host owns project, task and invocation identity and mints a new
generation whenever the graph, its sources or its inputs change. Handles and
cursors are short random ids resolved from server-side records; strings alone
never grant anything. An id resolves only for its owner under the owner's
latest generation: another owner is `foreign_owner`, an earlier generation
(retired for good once a newer one is seen) is `stale_generation`, an id from
another presenter instance is `restarted`, and anything forged or altered is
`unknown_handle` / `unknown_cursor`. A cursor is bound to its handle, mode,
pointer and position (`cursor_mismatch` otherwise) and can be re-read within its
generation. Request fields are read as own data descriptors; an accessor is
`request_invalid`.

## Budget

The allowance is in estimated tokens using Core's one request estimator,
`ceil(UTF-8 bytes / 3)` (`runtime/models/limits/token-estimation.ts`); every
figure is labelled `utf8-bytes/3`, estimated. The presenter measures the whole
encoded response: envelope, handle, pointer, counts, cursor and payload. Before
filling, it reserves the envelope at its widest (numbers at their largest, a
cursor in place of null), so the final text can only be smaller; a response
over the allowance is a defect raised to the host. When not even one unit of
progress fits (one code point, one child entry, or a record or its first
fragment), the result is `overflow` with `minimumEstimatedTokens`, the smallest
allowance that progresses; it claims neither fit nor empty data, and the request
stays valid. Every shown page that is not complete advances.

## Data handling

Everything is read through the walker's `frozen-own-data` mode: getters,
setters and inherited members are never invoked, own `__proto__`, `constructor`
and empty keys are ordinary data, and a container that is not frozen is
`subject_mutable`. Any other read failure, a Proxy trap included, is
`subject_unreadable` with no failure text. Long passes yield the event loop
periodically; an aborted `signal` ends the request as `cancelled` without a
cursor. There is no total row, text, byte or depth limit: the json mode's
slices concatenate to the node's canonical JSON exactly, and records mode
reaches every element. Canonical sizes are memoized per frozen container.

A shown view is a sample unless `complete` is true; consumers must not treat
values it does not show as checked.

## Consumers (pending)

Model inspect/processing tools, completion feedback (`resultHolds`, round
notes), both judge routes and the request transport are separate dependent
units; they bind the presenter to the host's result capability and owner and
generation identity. Tests: `runtime/model-presentation/**/tests` and the
real-graph drain in `src/tests/model-presentation-canonical-output.test.ts`.
