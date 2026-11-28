# Ordered actions in one decision

An evidence decision may be a single `tool_call`, or an `action_batch` with a
nonempty ordered `actions` array. Each member is the existing exact `tool_call`
shape, including its call ID and optional draft act/place. The reply's call IDs
are distinct. Provider usage belongs to the one outer response, never to its
members. Native providers select one batch tool, rather than emitting parallel
tool calls.

Each member uses the ordinary execution, permission, settlement, repeat and
drafting path. Every successful new action keeps its own receipt and saved Flow
step. Complete read/extract results enter the ordinary dataset and result path;
model preview policies never change an executor's inputs or stored output.
`core.run_nodes` remains a separate intentional replay of prior successful calls
and does not author new steps.

The node runner admits the offered executable node IDs, excluding its internal
opening observation and calls that write a draft without executing. A directly
executable host tool requires the backend-only `batchable: true` capability.
Missing capability means unavailable. Model inputs cannot opt a tool in. The
flag stays in host registry metadata and is removed from provider tool offers.
During the decision callback, a private asynchronous scope carries only the
offered registry's admitted tool IDs to provider preflight. Preflight rebuilds
the exact schema with that capability; serialized metadata cannot grant it.
Concurrent and nested decisions have independent scopes, and execution still
checks the registry directly.
Core model-control, completion, draft, loop and prior-call replay tools are not
batch members.

After each successful action, Core gives the host's `validateActionContinuation`
hook the retained original observations from before and after it and the
remaining calls. The trusted `actionContinuationScope` supplies project and
Flow IDs. These values are never read from the model's action input. The host
checks its own source and target identity; Core interprets no domain shape.
Missing scope, hook, fresh observation or provenance refuses continuation.
Declared observation keys use the normal top-level or `holder.member` grouping,
including a newly returned empty or null member. The callback still receives
the original whole evidence object.
Benign state changes such as entering a value do not themselves end a batch.

A failed dispatch or refused receipt ends the batch. A person-needed result,
including one the person has since cleared, ends it. Trusted permission
assessments preserve the ordinary gate and end the batch after any
permission-bound lasting act, including a preapproved act. The coordinator
also refuses continuation when a mixed or mutating tool has no completed
primary assessment for this exact call; auxiliary assessments cannot replace
it. A real receipt survives a later observer failure, which stops further work.
The coordinator
never speculatively executes a later member or automatically retries a finished
member after a partial batch.

The `core.action_batch` receipt reports each executed call and its outcome,
each skipped call and its reason, and whether a current observation is
available. Its current-view reference points to the final receipt; the ordinary
view channel delivers that receipt's current observation once. A new decision
chooses work from the remaining actions. Existing permission and lasting-act
ledgers remain authoritative on continuation and resumed attempts.

Implementation: `runtime/llm/action-batch/`; grammar and provider-neutral native
tools remain in their existing owners. The host hook is an additive optional
binding contract. Single-call callers keep their existing behavior.
