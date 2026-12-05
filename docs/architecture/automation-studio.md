# Automation Studio Architecture

The shared [retained record data contract](retained-records.md) describes full
field retention, typed metadata, compatible page schemas and durable exclusions.

Automation Studio is the FluxIQ authoring surface for explicit task instructions,
supporting recordings, generated policy graphs, and runtime debugging. It is a global
framework program, and a thin one: a controller of the framework that registers
endpoints and view state while the framework does the work (see
[Folder Ownership](#folder-ownership)). It must remain domain-neutral. Host projects provide the
signals, actions, events, capabilities, recordings, generated policies, and
runtime adapters for their own domains.

## Evidence Layers

Automation Studio separates evidence from interpretation:

```text
Explicit Task Instructions + Described Supporting Recording
  -> Normalized Timeline
  -> Signal Mining
     -> facts
     -> observations
     -> state/action correlations
     -> evidence claims
  -> Learned Task Model
  -> Generated Policy Graph
  -> Runtime Execution + Training Data
```

The task instructions define the automation. A recording is supplementary
evidence and cannot independently authorize an executable Flow or reusable
node. Its description explains what it demonstrates; that description is
separate from the task instructions. Normalization, mining, policy
generation, AI proposals, and runtime training create new artifacts that point
back to earlier evidence with stable references. This lets a host project
improve miners or regenerate policies without recapturing the task.

State and evidence are intentionally distinct in the proposal pipeline.
Reducers and state observations describe factual values; mining decides whether
those values were present before an action, changed after it, or merely provide
context. Generated policy nodes then surface pre-action evidence as
eligibility/readiness signals and post-action evidence as success expectations.
Recording mapper action inputs are preserved as action evidence and are not
promoted into policy state.

A recording is complete only once it is finalized: until `endedAt` is stamped
the timeline can still grow, and appends are refused afterwards.
`process-finalized-recording` refuses an open recording outright.
`create-recording-flow-proposals` still accepts one, because a caller may
legitimately want a preview of a recording in progress, but it no longer
returns silently. The result carries an issue naming the recording and the
number of entries it was built from, and the stored proposal is stamped with
`metadata.recordingOpenAtGeneration` and
`metadata.recordingEntryCountAtGeneration`, so the caveat outlives the
response. These proposals are inspectable diagnostics, not a recording-only
executable approval path. Neither field appears for a finalized recording.

### Instruction authority and recording migration

Every executable automation requires current, active, nonempty task instructions
owned by its Flow. Build and persisted execution enforce this at Core's service
boundary, including deterministic reuse and resume. An empty editable draft,
recording timeline, proposal diagnostic or internal graph primitive does not
establish user automation authority.

`service.instructionAuthority` owns durable readiness, admission and resume
checks through typed storage/control ports. The `get-flow-instruction-readiness`
endpoint exposes the result without returning instruction bodies. Recording
descriptions also live in nullable typed summary storage (migration 0026), so
the optional evidence picker does not hydrate captured timelines.

New recordings require an explicit description. Legacy recordings remain
readable and can receive a description without changing their captured evidence;
they cannot become unnamed supplemental build inputs. Instruction-led authoring
selects the steps needed for the written task rather than reproducing every
demonstrated retry or extra action. Direct recording/policy proposal activation
into executable Flows or reusable nodes is retired.

Existing automations with no task instructions must receive them before their
next run. Their graphs and history remain available. Legitimate existing written
Flow-owned instructions remain compatible; adding instructions to an old graph
does not retroactively verify that graph against the task. Known inferred/model
suggestions need explicit adoption, and recording descriptions cannot grant
authority. A valid deterministic run requires no new model call just to reuse
the saved automation.

## Folder Ownership

Automation Studio is a controller of the framework. Its program folder holds
endpoint registration and view state, and every capability behind an endpoint
lives in a framework area that any client of the automation runtime can use:

```text
packages/fluxiq/src/programs/automation-studio/   the controller
  index.ts          Public entry, fluxiq/automation-studio
  metadata.ts       Program catalog entry
  api/              handlers.ts and handlers/: permission, resource, one service call
  ui/               View-state contracts
```

Paths in this document are relative to `packages/fluxiq/src/` unless they begin
with `docs/`, `domain/` or `apps/`. The capabilities and where they live:

| Capability | Where |
| --- | --- |
| Endpoint names, request and response contracts | `api-contracts/automation` (browser-safe parts in `@fluxiq/contracts/automation`) |
| The service every endpoint calls: projects, Flows, runs, recordings, datasets, conversations, instructions, settings | `framework/automation-service/service` (`service.ts` is its facade) |
| Execution, node pack, actionability, route state, testing, learning and mining contracts, public `fluxiq/automation` entry | `framework/automation-service` and `engine/automation` |
| Persistence: catalog, canonical stores, migrations, indexes, ownership | `framework/persistence/automation` |
| The authoring model: evidence, state, signals, recordings, policies | `flows/authoring/model` |
| The Flow source language | `flows/authoring/dsl`, published as `fluxiq/automation-studio/dsl` |
| Flow building: bootstrap, drafts, versions, candidate trials | `runtime/flow-authoring` |
| The model loop and its limits | `runtime/llm`, `runtime/loop-limits` |
| Result verification and result checks | `runtime/result-verification` (checks in `check-*`), `runtime/result-control` |
| Recovery, live patches, Flow changes, adaptation confidence | `runtime/adaptation` |
| Project agents (supervisor, builders, repair) | `runtime/project-agents` |
| Recording normalization, gateway trace, policy and pipeline models | `runtime/recording` |
| Conversations, live activity, parked runs, action permission requests | `runtime/conversations`, `runtime/automation-activity`, `runtime/automation-parking`, `runtime/action-permission-requests` |
| Node and state scoring, fingerprinting | `runtime/target-matching` (`runtime/target-matching/fingerprinting/` is published as `fluxiq/automation/fingerprinting`) |

The boundary is checked, not just documented. The `program-controllers` rule
fails the audit if a file in the program sits outside `api/`, `ui/`,
`index.ts` and `metadata.ts`, and ratchets any function over 20 lines; the
`importBoundaries` configuration stops every framework area importing the
program, tests included. See [runtime ownership](runtime-ownership.md#studio-is-a-controller).

New domain-neutral model concepts belong in `flows/authoring/model`.
Pipeline-specific contracts belong beside the stage that owns them. Domain-specific
automation code, private recordings, generated downstream policies, and domain
assets do not belong in this repository.

In `framework/automation-service`, `service.ts` owns repository coordination,
transaction ordering, recording mutation locks, and the stable public service
API. Pure policy/proposal transformations live in
`runtime/recording/policy-model.ts`; pipeline index and per-recording
pipeline-document invariants live in `runtime/recording/pipeline-model.ts`.
Neither model module imports the service facade. Evidence construction remains
in the facade because its persistence sequence and domain-registry lookups are
coupled to the current transaction boundary.

The chat a person types into is not part of this program. It is
`@fluxiq/ui-components`, which each client mounts through ports (see
[workspace](automation-studio/workspace.md#the-chat-ui)). The extension's
chat is a thin adapter over it, and Core's panel renders it as the assistant dock
on every page.

## First Core Contracts

The initial canonical contracts live under
`packages/fluxiq/src/flows/authoring/model`:

- `RecordingSession` stores an append-only timeline with an initial state
  snapshot, timeline entries, notes, source descriptors, action channels, and
  environment metadata.
- `StateSnapshot`, `StateNamespace`, and `StateValue` model observable state as
  independently addressable signals instead of one opaque JSON blob.
- `SignalRegistry` describes signal paths, comparators, default weights,
  volatility, persistence, tags, sensitivity, and derived-signal provenance.
- `ActionDefinition` describes available domain-neutral action types,
  parameters, capabilities, preflight requirements, and safety metadata.
- `PolicyGraph` and `PolicyNode` describe runtime decisions with eligibility,
  readiness, actions, success conditions, failure conditions, invariants,
  timeout, retry, recovery, outgoing edges, and source evidence.
- `RuntimeActionAttempt` records runtime action lifecycle data in a shape that
  can be compared with operator recordings.

These contracts are intentionally richer than the existing shallow Automation
Studio prototype types. The prototype exports remain in place while the
canonical model is adopted incrementally.

## Canonical Flow Foundation

Automation Studio is moving from separate Task and Routine authoring concepts
to one owner-independent **Flow** artifact. The first additive contract lives
in `flows/authoring/model/flows.ts`; it coexists with the legacy task/routine-owned
`AutomationStudioFlowDocument` while compatibility and storage migration are
implemented in later slices.

A canonical Flow declares its project, global or domain scope, private/public
visibility, origin, source ownership, typed input/output interface, variables,
graph, execution defaults, publication metadata, and evidence provenance. A
public Flow has an immutable published version and interface snapshot, which
will later be projected as a reusable composite node in the same scope.

The initial Flow type system covers primitives, JSON, unknown values, arrays,
records, and named schemas. `validateAutomationStudioFlow` validates IDs,
scope, ports, defaults, local graph structure, source metadata, execution
defaults, and publication invariants before future storage or execution paths
consume the artifact. Node-definition port compatibility is deliberately
deferred until the node registry is migrated to its canonical contract.

Flows may be visual-owned or code-owned. The Source editor generates stable
declarative TypeScript, and explicit conversion makes either visual IR or a
validated constrained module authoritative. Code-owned graphs are read-only
in the visual editor and retain compiler/source digests.

### Where a run begins

A run begins at the node its caller names. A live-patch rerun, for example,
names the node that failed. When no node is named, Core chooses the start from
the graph alone, with `chooseAutomationStudioStartNode`, and never from the
order the nodes are listed in. That order carries no meaning: the project graph
index returns a Flow's nodes sorted by id, and a recorded node's id carries an
unpadded timeline number, so `entry.10` is listed before `entry.2`.

1. **A declared start.** When the graph has exactly one `builtin.control.start`
   node, the run begins there, whatever else the graph holds.
2. **The root.** With no Start node, the run begins at the one node that no
   edge from another node of the graph enters. A node's edge to itself, and an
   edge from a node the graph does not hold, do not count. An End node that no
   edge enters is a root only when no other node is, because a run that begins
   at End finishes there.
3. **Otherwise the run refuses.** It fails before any node runs, with no
   attempt, and its message names the case:
   - several Start nodes;
   - no Start node and several roots, naming up to five of them;
   - no Start node and no root, because every node has an edge into it from
     another node, which only a cycle allows;
   - no nodes at all: "No start node is available in this flow."

A compiled plan's `startNodeId` is chosen by the same rule, and is `null` where
a run would refuse.

A partial run also names where it stops: `stopAfterNodeId` in
`AutomationStudioGraphExecutionOptions` (`engine/automation/partial-run/`).
The run ends `succeeded` with `stopReason: "stopped_at_node"` once that node has
run and its attempt is recorded, without leaving it by any way: its edge, its
failed route, a continuation past a failure, its declared skip, or a forward
state route. A state route from another node that would take the run strictly
past the stop node -- to a node reachable from it with no way back -- stops the
run too; a route back to an earlier step is followed, and a route onto the stop
node runs it. Like `startNodeId`, it belongs to the root graph:
`runCanonicalAutomationStudioFlow` never hands it to a Call Flow child. A partial
run tests part of a Flow; it never decides whether a change is kept (see
[Applying a runtime patch waits for a judged whole run](#applying-a-runtime-patch-waits-for-a-judged-whole-run)).

A chain generated from a recording has exactly one root, its first candidate,
so a Flow generated into an empty Subflow begins at the first recorded action.
A chain appended beside other nodes gives the graph a second root. Connect the
chains, or add a Start node, before running it.

## LLM-Assisted Deterministic Automation

The [observed runtime repeat guard](automation-studio/observed-runtime-repeat.md)
can stop a third identical dispatch after two positively observed unchanged
visits. Its optional host evidence remains private and preserves existing
retry, completed-act and uncertain-effect protections.

A model's own calls are watched for loops in the evidence loop, for every role and
with no model call: repeats with only the words changed, cycles, stretches with no
progress and the same fix again are steered, refused and then signalled to the
caller ([failure facts](automation-studio/failure-control.md#loops-when-calls-that-each-ran-get-nowhere)).

The next additive Flow expansion treats a Flow as the complete automation
object: interface, router, subflows, scoped instructions, runs, adaptations,
settings, provenance, and publication lifecycle.
The LLM harness is used to generate, repair, adapt, and improve deterministic
automation, then successful behavior is compiled back into durable Flow
structure so token usage scales with novelty rather than execution count.

New Flows are fail-closed: normal execution, no LLM intervention, manual
proposal review, and no automatic adaptation promotion. Fully adaptive
behavior remains an explicit opt-in. Explicit runtime assistance has three
lanes, each against an exact Flow revision. `diagnosis_only` makes one
diagnosis request and cannot patch or create an adaptation.
`diagnose_and_adapt` diagnoses, may gather evidence, and ends in at most one
runtime target-override proposal. `explore_and_adapt` diagnoses, gathers
evidence, and live-tests the runtime patches it proposes within the Flow's own
adaptation policy. Neither adapting lane has a fixed call count; see
[Iterating adaptations and their bounds](#iterating-adaptations-and-their-bounds).
Both may persist proposals for manual review, and neither can auto-apply one or
authorize external side effects. A `diagnose_and_adapt` target override is
structurally validated as an opaque target object and then passes the same
domain check every target override passes, proposed or executed; see
[Repair targets and their refusals](#repair-targets-and-their-refusals). The
proposal records only categorical target/node resolution provenance, is marked
high-risk/external-side-effecting, and is never run as a live patch. The
canonical graph changes only through the adaptation review endpoint,
`review-flow-adaptation`, whose apply runs the promotion gates.
Because a `diagnose_and_adapt` run is schema-bound to this one proposal
kind, Core enables action-target proposal creation for that run even when the
Flow's normal policy is locked. It does not enable live patch execution,
auto-application, external side effects, or any other mutation class. An
`explore_and_adapt` run gets no such exemption: its patches are held to the
mutation flags the Flow's policy actually sets.

Every provider request carries server-enforced input, output, and total token
limits. Core defaults are 8,000 input, 2,000 output, and 10,000 total tokens.
Persisted Flow settings still carry a call count from one through 64, which the
settings API requires, but no run takes its call count from it. A call count
is configuration, not a property of a runtime intent: only `diagnosis_only` is
fixed at one call, because one diagnosis is all it asks for. What bounds every
other run is its budget; see
[Iterating adaptations and their bounds](#iterating-adaptations-and-their-bounds).
No request setting may raise the absolute total-token ceiling above the
model's context window, 1,000,000 tokens
(`AUTOMATION_STUDIO_LLM_ABSOLUTE_MAX_TOTAL_TOKENS_PER_REQUEST`). Core measures
a request once, with one estimator (UTF-8 bytes / 3), on what the provider
says it will send (`measureInput`), or on the packed request only when the
provider gives no measure (t748: the packed request carries the whole node
catalog, which is never sent, so counting it refused requests whose sent
messages fit whenever a node gained a parameter), and rejects it before provider invocation when that estimated input plus the output
allowance exceeds the effective total. The refusal states the estimated tokens,
the bytes and the window; nothing is trimmed to fit. Provider transport output
is untrusted: the harness parses strict registered structures, rejects extra
fields and malformed usage, normalizes provider throws to terminal diagnostics,
and persists only a compact structured-result summary without provider
free-text or arbitrary metadata.

Core exports a production transport seam and built-in DeepSeek and native Anthropic (Claude) adapters.
The adapter has one fixed HTTPS chat-completions URL and a configured set of
DeepSeek models (`AUTOMATION_STUDIO_DEEPSEEK_MODELS`: `deepseek-flash`, the
default, and `deepseek-v4-pro`); a model outside that set is refused by name,
with what replaced it where DeepSeek withdrew it, before a request is built.
User/Flow endpoint overrides, redirects, and unbounded response reads are not
supported. Every provider call passes through Core's default provider-retry
seam. A fault that may pass (a 429, a 5xx, a network fault, or a throw no
adapter named) is asked again until it is answered or stopped, by no count and
no clock, after waits that double from 1 s to 60 s and start over on an answer
(`runtime/models/retry/`; a `Retry-After` up to the longest wait is waited in full,
a long wait is said in the chat, with the screened cause of a throw no adapter named,
and a Stop ends it at once). Deterministic refusals are not retried there. A call's clock is
how long the provider may be silent, started over at each sign of the reply
(`silence/clock.ts`), so a reply that keeps arriving is read to its end;
only a provider that gives no sign is bounded as a whole. Three faults are not slept
on and wait for the person instead, resumable: a `Retry-After` longer than the longest
wait (`llm.provider_asked_to_wait`, told when to come back), and the identical throw
(class, message and line) five times in a row with nothing to show it was sent
(`llm.provider_threw_the_same`, told what was thrown), and asks of one kind that run out of
time five times in a row with no sign of a reply (`llm.provider_timed_out_the_same`, counted by run). Requests use a concrete output
allowance, a bounded timeout and abort signal, request/idempotency identifiers,
and an opaque scoped secret resolver. A per-run reservation ledger is shared by
every call a recovery makes (the diagnosis, each evidence decision, and the
patch), so the total-token, output-token, and estimated-cost budgets are
reserved before transport dispatch. No count of calls is (t1056): the 250-call
runaway backstop ended cheap recoveries before their money did. Each call is
reserved at its own measured input tokens and, when the provider prices calls
(`estimateCostUsd`), at its own worst-case price under the call's cost ceiling,
never at its window-sized limit. Every request of a retried call is charged as it
fails and the next one held before it is waited for (`runtime/llm/build-purse/call-admission.ts`),
in the run's budget and the build's purse alike, so either ends a call that keeps
paying. The one rule is `runtime/models/failures/charge.ts`: what the call reported or
its adapter measured (the input as the provider counted it, or as Core measured what
was sent, and the output that had arrived); nothing where the provider refused before
generating or nothing was sent; and its hold where it was sent, or may have been, and
nothing was measured.

**Native Anthropic (Claude), t816.** `createAutomationStudioAnthropicProvider`
uses the fixed `https://api.anthropic.com/v1/messages` endpoint, API version
`2026-10-21`, opaque per-call key release, manual redirects and bounded reads.
`createAutomationStudioAnthropicPanelCommandModel` supplies the same transport
for conversation decisions. Both stream SSE at the selected model's native
128,000 output maximum; the harness's 8,000-token reply reservation is a budget
estimate, never the wire output cap. Removed sampling parameters and unsupported
`thinking: disabled` are not sent. Claude 4.5+ accepts input plus
`max_tokens` beyond its context window when the input itself fits. Generation
that fills the remaining window reports `model_context_window_exceeded`, which
Core treats as paid truncation, never a successful structured answer; no page
evidence is trimmed. See the provider's
[overflow contract](https://platform.claude.com/docs/en/build-with-claude/context-windows#context-window-overflow-behavior). A request and its body read share the same
deadline; refused, truncated and malformed paid replies retain usage and cost. Decoded
content, nested JSON-text layers and the final structured answer are credential
screened before raw reply logging or return. Rejected raw answers stay unlogged.

The browser-safe `fluxiq/automation/llm-models` export retains the
DeepSeek names and adds `AUTOMATION_STUDIO_ANTHROPIC_MODELS`,
`AUTOMATION_STUDIO_ANTHROPIC_DEFAULT_MODEL` (`claude-haiku-5-5`, the built-in default; user 2026-11-20, t1012) and
`AUTOMATION_STUDIO_ANTHROPIC_MODEL_LIMITS`. Sonnet, Haiku and Opus 5.5 have 1M
context and 128K output. `FLUXIQ_LLM_DEFAULT_MODEL` accepts either provider's
configured IDs; an explicit DeepSeek factory remains usable under a Claude
global default. Explicit mismatched provider/model/key settings are refused;
there is no cross-provider fallback. The host infers missing settings from a
selected key's metadata, and revalidates authenticated key-use authority on every call.
Secret Keys stores the compatible `Anthropic` provider value while the panel
labels it **Anthropic (Claude)**; Flow settings persist `anthropic` and the
chosen model/key without loading key values.

Both adapters share provider-neutral task prompts, evidence preflight, schemas
and refusal screening under `runtime/llm/provider-task` and
`provider-transport`. Anthropic receives a transformed native schema when its
closed-object and grammar limits permit it. Arbitrary maps or schemas exceeding
24 optional fields or 16 unions use a closed native envelope containing
`result_json`, a serialized copy of the original answer. This reversible adapter
framing preserves every nested parameter; the unchanged original schema is
validated locally and Core's harness applies its usual semantic checks. No
scenario-specific model guidance is introduced.

**An evidence decision goes to Anthropic as one native tool call** (D12, t1038).
Its schema (`decision.oneOf`: `complete`, `amend_draft`, a `tool_call` per offered
tool) has no native grammar, and inside `result_json` the model wrote the whole
decision escaped; 25 of 463 recorded decisions could not be read. So the
provider-neutral `runtime/llm/provider-task/decision-tools/` turns each variant
into a tool: its name is the tool's id or the kind with every character outside
`[a-zA-Z0-9_-]` written `_` (numbered on a clash, at most 64 characters, so the
same names fit DeepSeek), its input the variant without its constant `kind` and
`toolId`, with the wrapper's `summary` first and a tool call's `input` nested as
before; built from the schema alone, so the same offer is the same bytes. A call
is read back by looking its name up in that offer, into exactly the wrapper the
loop read before, and goes through the same reading and checks
(`llm/anthropic/task-answer.ts`) against the unchanged schema. The request sends
those tools (`models/providers/anthropic/decision-tools-wire.ts`) with
`tool_choice: {type: "auto", disable_parallel_tool_use: true}`, no output format,
and a user message without `outputSchema`, its `context` byte for byte the same;
the system prompt asks for exactly one call. A tool whose input schema is wholly
closed is sent `strict` in its grammar form while the request's grammar limits
(20 strict tools, 24 optional and 16 union parameters, across all of them) hold,
in offer order; every other tool goes as its schema is. Forced tool choice is a
400 on Sonnet and Opus 5.5, and on Haiku it would stop a continuing judge from
answering in text, so no model gets it: a reply with no call, two calls, an
unknown name or an unreadable input is a paid `llm.provider_output_invalid` whose
account says which (`tool_call_missing`, `tool_call_several`, `tool_call_unknown`,
`content_invalid`). A judge that continues such a decider sends the decider's
tools, tool choice and system unchanged -- a changed tool choice or an added
output format would miss the cached messages -- and answers with its JSON object
as plain text, read and checked against its own schema; a tool call there is
`tool_call_unexpected`. A provider built with `decisionTools: false`, or a
decision schema the tools cannot express, keeps the JSON-text transport.

**The strict set fits the grammar the platform compiles** (t1093). The counted
limits are not the whole of it: the structured-outputs page names "additional
internal limits on the compiled grammar size" with no number. On 2026-11-27 the
web panel's first decision -- 12 tools, 8 strict, within every count -- was
answered in 177 ms with HTTP 400 "The compiled grammar is too large, which would
cause performance issues. Simplify your tool schemas or reduce the number of
strict tools." (Sonnet refused the same body). So where Anthropic refuses a
request for its grammar (that message, or the page's "Schema is too complex for
compilation"; `models/providers/anthropic/strict-fit/grammar-refusal.ts`), the
adapter demotes one strict tool to non-strict and sends the request again
(`llm/anthropic/provider.ts`): the one whose schema as sent is largest, ties by
name, with `complete` kept strict longest (`strict-fit/demote.ts`). It is the
platform's refusal answered by changing the request, not a retry: each pass
removes one strict tool, so it ends by itself, and a refusal is free. The strict
set the platform then accepted is held for that exact offer -- the digest of
every tool's name, description and input schema in order -- for the rest of the
process (`strict-fit/held-fits.ts`), so every later request of the offer is the
same bytes and the prompt cache holds. The held set only narrows: a tool the
refused request sent non-strict never turns strict on the budget a demoted tool
freed. A tool sent non-strict is still checked against its unchanged schema.
With no strict tool left the refusal stands. A judge continuing a decider sends
the decider's accepted tools unchanged, so it never needs this.

**A refused request says why** (t1093). On any 4xx or 5xx the adapter keeps the
API's own error type and message, screened for the credential and for
locator-shaped text, on the failure's refusal record; writes them into the
call's step (`response.json`, beside `meta.json`'s `httpStatus`); and a 4xx's
words read "the model provider refused the request: <its message>" (a 5xx's,
"the model provider answered with a server error")
(`runtime/models/failures/refused-words.ts`, used by
`automation-activity/wording/failure-code-words.ts` and the chat's
`conversations/instructions/interpret.ts`). The step's `decision.json` keeps
`refusal: {status, type, message}` beside the code, read only from a real
`AutomationStudioLlmProviderError` (`llm/step-log/model-step.ts`). A build's
ending quotes it from the diagnostic's `accounting.providerRefusal`, read back
through the refusal record's own parse (`conversations/commands/progress.ts`);
a builder that the provider refused hands the record back on its return
(`providerRefusal`, `project-agents/contracts/builder-return.ts`, set in
`project-agents/dispatch/ending.ts`), which the person's return card quotes
(`automation-activity/project/return-words.ts`) and the supervisor's view of the
return leaves out, since a provider fault is nothing the supervisor can act on.
The failure's own message stays "Anthropic refused the request." so no
provider sentence reaches text a model reads; and a loop ended by a run of
server errors says so (`flow-authoring/bootstrap/generation-failure/loop-provider-unavailable.ts`).
"The model could not be reached" is said only for a call that got no answer
(`llm.provider_network_error`).

**Anthropic contract check.** `node scripts/anthropic-contract-check.mjs --env
<.env.local> <step-log dir | request.json>...` sends the first request Core
built for each distinct call in a step log (`FLUXIQ_LLM_STEP_LOG_DIR`: one per
provider, model, task kind, role, phase and exact tool offer) to the Messages
API, as written except `max_tokens` (16) and `stream: false`, and prints only
each status and, on a refusal, the API's error type and message. It reads
`CLAUDE_API_KEY` from the env file named and never prints it; `--dry-run` lists
what it would send. A refusal is free; an accepted request costs about
$0.01-0.03. It takes recorded bodies because a decision's tool offer holds the
domain's own tools beside Core's, which only a run of that domain builds.

**An evidence decision goes to DeepSeek as one native function call too** (D12, t1038), from the same
`provider-task/decision-tools/`. The request (`llm/deepseek/request-body.ts`) sends `tools` as
`{type: "function", function: {name, description, parameters}}` and `tool_choice: "required"`
(`models/providers/deepseek/decision-tools-wire.ts`), in place of `response_format: json_object`; the tools come
before the messages so the unchanging part leads the prompt, and the user message has no `outputSchema`, its `context`
byte for byte the same. DeepSeek's API reference allows `required` ("the model must call one or more tools") only
outside thinking mode, and every request is sent with thinking disabled, so both configured models take it; a named
tool would be no use, since the decision is which tool. There is no documented switch against several calls, so more
than one is refused. Strict mode is a beta (the `/beta` base URL, every object closed and every property required),
so tools are sent non-strict and the call is checked against the unchanged schema. The reply's
`choices[0].message.tool_calls[0].function` is read (`models/providers/deepseek/response-envelope.ts`: its
`arguments` is a JSON string) and mapped back by the same lookup into the wrapper a JSON decision is, then takes the
same normalization (`llm/deepseek/response-envelope.ts`) and the harness's reading. A reply with no call, two calls,
an unknown name or arguments that are not a JSON object is a paid `llm.provider_output_invalid` whose account says
which (`tool_call_missing`, `tool_call_several`, `tool_call_unknown`, `content_invalid`, `content_not_object`); a
reply cut off (`length`) is `llm.provider_output_truncated`. Every other task (judge, diagnosis, bootstrap, patch, the
chat's panel command) keeps the JSON-object transport, as does a provider built with `decisionTools: false` or a
schema the tools cannot express. The step log's `response.txt` shows the call by name with its arguments laid out.

Anthropic's `input_tokens` excludes cache creation and cache reads: Core adds
both to its normalized input count, and prices uncached input, five-minute
writes, one-hour writes, cache hits and output separately. Haiku's above-100k
prompt tier applies to the whole prompt. Estimates reserve an all-write input
case; charges use the provider's reported split, including unsuccessful paid
replies. A stream interrupted before its final usage delta leaves the bill
unknown, preserving Core's conservative reservation; its initial output count
is never treated as the completed bill. A run's money is its own purse, never the model setup's (t1146); an
isolated Lab's explicit `FLUXIQ_LLM_RUN_COST_CEILING_USD` (under `FLUXIQ_LLM_RUN_COST_CEILING_SCOPE=test`) lowers it.
Usage carries `cacheWriteInputTokens` beside the read/miss split, and the
estimate prices a call its cache serves part of (`cacheHitInputTokens`) at the
cache-read rate: the count of decisions left prices coming decisions that way,
while the purse still holds each call at the all-write worst case.
Rates and API details were checked on 2026-10-30 against Anthropic's
[models](https://platform.claude.com/docs/en/models/overview),
[Messages](https://platform.claude.com/docs/en/api/messages/create),
[structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
and [pricing](https://platform.claude.com/docs/en/about-claude/pricing) references.

**A model call is paid for by the person it is made for, and needs nothing
else.** Building, exploring, repairing, verifying or judging, diagnosing and
adapting a Flow all call the model on the authenticated caller's authorized Secret Keys
key. No execution grant exists: nothing is issued, leased, preflighted,
digest-checked, confirmed for size, or revoked before or during a provider
call. The caller is `AutomationStudioLlmModelCaller`
(`runtime/llm/model-caller.ts`), `{ actorUserId, actorSessionId }` -- the person
whose key pays. It is not an authorization, and nothing holds, checks, or
revokes it.

The shipped host binds one resolver,
`createAutomationStudioSessionKeyProviderResolver`
(`runtime/llm/session-key-provider.ts`), with
`automationStudio.bindLlmExecutionProvider(resolver)`. A request with no
caller resolves no provider. With a caller it returns the configured provider adapter
whose secret is resolved per call: the Flow's chosen matching key, or the caller's own newest enabled key for that provider,
released through a one-use Secret Keys authorization for the actual authenticated
session or trusted client. Authority and the selected key are checked again at
consumption. Durable host protection permits restart with no unlock step;
ordinary panel logout does not end an independently approved client's access.
Automation Studio never accepts or retains a password or PIN. An expired or
revoked principal receives no key. Missing configuration and stored-key recovery
failures remain distinct from authentication refusal; see
[Model keys](platform.md#model-keys). The
provider refuses an outbound body that contains the secret. The model is the
request's supported `modelId`, the selected provider's default when only a
provider is pinned, or Core's configured default. An unknown explicit model is
refused. Recovery and caller-paid judging preserve the Flow's provider, model and named-key settings; the legacy `host` value means unspecified. The resolution carries Core's default per-call token,
timeout and cost limits (USD 0.25 per call, USD 2 per run) as defaults the run
budget applies, not as checks of their own. Provider secrets are decrypted just
in time at dispatch and never retained or persisted. Core never reads a
provider key from the environment.

**A call's deadline ends its body read too** (t613). DeepSeek answers a
non-streaming request it has queued with headers and then blank lines until it
is scheduled, and Node's `fetch` was seen to keep reading such a body after the
call's signal fired. So the adapter reads every reply under the call's signal
(`runtime/llm/deepseek/bounded-read.ts`, through `signal-race.ts`): when it
aborts, the read ends at once as `llm.provider_timeout` (retryable), the body
is cancelled, and the step log's `meta.json` is written then. The Flow model
call (`runtime/llm/deepseek/provider.ts`) and the chat window's call
(`runtime/llm/deepseek/panel-command.ts`) share this one path. The retry seam
(`runtime/llm/provider-retry/`) still sees a retryable timeout, which it
leaves to the evidence loop rather than re-sending.

**Spend is bounded by the loop's budget.** The run ledger reserves every call
before dispatch against the run's token, output-token and estimated-cost
budgets. The Flow setting `adaptationPolicySettings.maxEstimatedCostUsdPerRun`
(the policy's `maxEstimatedCostUsdPerRun`), when set, is the run's total
estimated-cost ceiling for recoveries; otherwise the resolution's default
total applies. A build is different: one purse per Flow creation, across every
build of it until a Flow is proposed or a build ends not doable, is its only
cost authority, at the run's budget (`budgetUsd`, $0.25 per task by default from
the settings registry's one `FLUXNODE_DEFAULT_BUDGET_USD`; user, 2026-12-04),
which only a Flow limit a person chose and the Lab's scoped test ceiling lower.
The model setup names no money of its own (t1146)
([One purse per Flow creation](automation-studio/llm-flow-bootstrap.md#one-purse-per-flow-creation)).
[Iterating adaptations and their bounds](#iterating-adaptations-and-their-bounds)
lists the guards.

**Paying for the model is not permission to act.** A build or run may carry
`permittedConsequences`, the lasting consequence classes the person allowed its
actions. The consequence permission gate still asks before a consequential act
-- moving money, deleting, sending or publishing -- that neither
`permittedConsequences` nor the person's instruction covers, raising
`permission_required`; see
[What a recovery may do that outlasts it](#what-a-recovery-may-do-that-outlasts-it).

Flow Settings exposes Core's supported providers and configured model set
(DeepSeek and Anthropic/Claude), selects only enabled Secret Keys metadata in
global or current Flow scope, and persists `llmProvider`, `llmModel`, and
`llmSecretKeyId`. It stores no per-request `llmExecutionSettings` (input/output/total
token limits, call count, timeout, per-call estimated-cost cap, or provider
retries): no run read them (a run's money is its purse, t1146, and call limits
come from Core's model setup), so t1149 removed them from the form, save
payload, settings projection, fingerprint, and new Flows, and
`update-flow-settings` refuses `llmExecutionSettings` as no longer a Flow
setting. Every live call still passes through Core's provider-retry seam
described above. Runtime Debug exposes separate **LLM diagnosis** and **Diagnose
and propose adaptation** modes, which start a run with the matching
`runIntent`; it does not offer `explore_and_adapt`, which is reachable through
the API. Server failures are presented as fixed, sanitized messages.

`run-runtime-session` turns a `runIntent` from a signed-in actor into the run's
`llmExecution`, an `AutomationStudioRuntimeSessionLlm`
(`runtime/llm/runtime-session-llm.ts`): the caller plus the intent, one of
`AUTOMATION_STUDIO_RUNTIME_SESSION_LLM_INTENTS`. Ordinary deterministic modes
carry none. Every explicit runtime lane creates a fresh runtime session: the API
and service reject a supplied `runId`. As defense in depth, diagnosis execution
sets graph cross-domain authorization to an empty set instead of reconstructing
it from session metadata. A diagnosis-only run executes the already-authored
deterministic Flow through the same bound IO, importer-native, and host-runtime
capabilities as an ordinary run, preserving its existing Flow and domain
authorization. Its intent cannot add cross-domain grants or authorize external
side effects, and it disables LLM patching, recovery retries, adaptation, and
promotion. Target-level restrictions, such as a downstream test lane permitting
only local fixtures, remain the responsibility of the importing domain policy
rather than generic Core.

> **Removed in t1114.** FluxNodes are the only way to use FluxIQ Core (user, 2026-11-30). The program endpoints named below that built, ran, stopped or held work -- `generate-flow-bootstrap-adaptation` -- are gone; a FluxNode run (the FluxNode API, its `runs/{id}/stop` and `runs/{id}/control`) does that work for every client. The passage below is kept as history.

The typed `generate-flow-bootstrap-adaptation` endpoint builds a blank Flow
from its instructions. Its caller is the request's authenticated actor; it
takes the project, the blank Flow, and optional `permittedConsequences`, and
rejects runtime, idempotency, adaptation-mode, dry-run, and external-side-effect
flags. It reads the Flow's dependency digest and settings revision as they stand
as the proposal's base binding, and returns only the proposed adaptation
identity, status, risk, source-instruction IDs, base binding, and bounded
provider accounting. It neither applies the proposal nor mutates or runs the
Flow; UI review/application and runtime adaptation remain separate phases.

A run's intent selects its lane -- which recovery, adaptation and promotion
behavior the run has -- and is recorded as audit metadata. It does not authorize
or filter model task kinds. [What the shipped app reaches](#what-the-shipped-app-reaches)
lists which runtime paths each intent gives a provider.

### Judging a finished run's result, including an empty one

Every run that reports success has its result judged against the request before
it is returned (`runtime/result-verification/`). Core's own counts answer first
and cost nothing: a run whose every row was refused by record validation, and a
run whose stored rows lack a value the Flow's own record schema declares
required, are refused deterministically, because neither can be excused by any
reading of any request. Everything else is put to one `loop_verification` call,
asked twice when the first answer is not `yes`.

Search wording describes how to retrieve candidates unless the request explicitly
requires literal title or name text. Judges still compare each candidate's actual
type and content with the request; matching a query alone proves no qualification.
When a judge claims a condition alone omitted named rows, Core checks those names
against stored rows and excluded-copy evidence before following repair advice.
Claims containing a genuinely missing row remain refusals.

**An empty result is judged like any other, as of 2026-09-24.** Until then a run
that stored no rows was exempt: an empty record set was recorded
`core.result.no_records` and a run with no record set at all
`core.result.nothing_to_judge`, and neither was ever put to a model. The
exemption existed because a verification reached from an empty result had once
entered provider resolution and never returned (2026-09-20), and it cost the
product the judgement it most needed — an empty table where the person asked for
rows was the one answer nothing looked at, and because nothing refuted it,
nothing repaired it. An empty answer is now judged on the request's own terms: it
is `confirmed` where the request makes finding nothing the right answer and the
Flow's steps show it looked, and `refuted` where the steps show it never looked
or could not have stored what it found. A refutation reaches the same
wrong-answer route a non-empty one does, so the repair re-enters exploration.

**A yes is held to the answer the build declared (t757).** A project build's
task spec part may declare `answer: { kind: "records", columns }`
(`runtime/project-agents/contracts/task-spec.ts`), and the judge's checklist carries it.
Where a part owes records and the run stored none, a yes becomes `unsure`,
`core.result.requested_output_missing`, carrying `requestedOutputMissing` (the
parts and columns owed) and Core's sentence as the reason, so the trial is not
promoted and a finished run fails (`runtime/result-verification/requested-output/`). A
first yes so held is not asked again to confirm it. The empty answer stays a yes
only where the run's own record shows it honest: a read that saw its list end
(`automationStudioResultReadObservedEnd`) and kept nothing, or reads that all
saw their lists end and an answer that kept none of their rows. A part with no
declared answer owes nothing, so action-only requests are judged as before.
Nothing here reads the request's words. The judge's summary also lists the
single value each step returned (`returned`, from `outputs.value`), labelled as
handed on and not a stored record (`runtime/result-verification/returned-values.ts`).

**The declaration is switched on (t764).** The plan tool takes `answer` on a part, and the supervisor's guidance tells it to declare one for a part whose result is rows of values; the judge's checklist copies it, a changed `answer` counts as a change to the part in an amendment (its carried proposal is dropped), and the project build's promotion sends the declared parts and columns with the proposal (`requestedOutput` on its trial), which apply saves on the Flow's judged-trial record (`runtime/flow-authoring/version/judged-build-trial/`). A finished run's check reads them through the `requestedOutput` port (`runtime/result-verification/run-outcome.ts`) and passes them to `verify`; a Flow saved without a declaration is judged as before.

**The whole verification is bounded**
(`runtime/result-verification/deadline.ts`). Resolving the provider, reading the
instructions and the run detail, and both calls run inside one deadline —
`AUTOMATION_STUDIO_RESULT_VERIFICATION_DEADLINE_MS`, 120 s by default, and the
caller's own cancellation ends it too. Nothing inside that path carries a
timeout of its own -- resolving the provider waits on Secret Keys, and the run
detail is read through the project database's single serialized operation
queue -- so the deadline is the only bound. A verification that does not settle
is recorded `core.result.verification_did_not_finish`, `unverified`, with
the run keeping the status its steps earned. That is the same treatment a run
gets when no model is configured, and the reason is the same: nobody judged this
result.

**A check whose call did not come back for a temporary reason is asked again
(t473).** A call that ran past its own timeout, or met a fault the adapter
calls temporary that the provider retry policy could not get past, gave no
answer rather than a wrong one, so each of the two checks is asked up to
`AUTOMATION_STUDIO_RESULT_VERIFICATION_ASKS_PER_CHECK` (2) times with the same
evidence (`verify.ts`). The provider retry policy leaves a timeout to the loop
above it (`runtime/llm/provider-retry/`); for a verification this is that
loop. Each ask is a call of its own under the run's budget or the build's purse.
A refusal by the purse, an unreadable reply and a cancellation are not asked
again. A build's judge (`runtime/result-verification/build-test/judge.ts`) runs each
call under the build's own per-call timeout, the resolved provider's
`timeoutMs` that every build decision gets, rather than the harness's 20 s
default, and its deadline is sized from it
(`automationStudioResultVerificationDeadlineMs`: every ask at that timeout plus
30 s, never less than 120 s). A judge whose every call still failed is
`not_judged` with the cause, never `unknown` and never a no. A candidate trial
its judge did not judge keeps its evidence, and the next test of the same
revision asks the judge again on it instead of running the Flow again
(`framework/automation-service/service/candidate-trial/run.ts`, `port.ts`). Live run
`run-mv5q4j5c-49bfb5e2` lost an 84-second trial to a judge cut off at
19,985 ms.

An affirmative check with missing row-local exclusion quotations remains
unconfirmed when no stronger omission, numeric contradiction or advised graph
change was found. Core asks for the exact missing name/quotation proof using
the same screened task and result, sharing the existing two-asks-per-check
allowance with temporary failures. Corrective feedback requires declared
denied keys and passes the credential/evidence screen. A corrected yes still
needs normal confirmation; persistent deficiency is `not_judged` for a
candidate and cannot promote it. The exact revision/digest may reuse its
retained trial evidence for another judgement without repeating the graph.
Actual refutations and strict row identity rules retain their existing gates.

Output-processing filters retain evidence of the values Core actually tested,
alongside their excluded-row account. The result summary screens that evidence
under the same denied-key and credential rules as the rows themselves. Supported
readings can use the existing measured-exclusion path, as native read filters do:
the judge must still connect the condition to quoted words of the request, but
need not explain each row separately where Core has established why it failed.
Legacy, unavailable, conflicting or withheld evidence retains the original
row-level obligations. Processing evidence does not supply a model approval or
change the final verdict rules.

A settled condition, on a native read or a processing filter alike, is accounted
for only by a sentence that names it and itself quotes the request. This is
deliberately stricter than an unsettled row: Core has measured that the rows fail
the condition, so what is left to show is that the condition is the request's, and
naming the rows beside a request quote does not show that. The settled sentence
offers only what this rule accepts (lead decision, 2026-11-03): the condition's
number, and its tested column only where the rule can read one and it is not one
of the answer's own columns, which a reply lists routinely.

The tested cells and the evaluated condition are the result check's evidence, and
no public read returns them. No dataset endpoint returns a left-out row, so the
store removes both in the one function that builds a dataset summary, which every
list, page and run-detail read goes through. Only
`listRunDatasetsForVerification`, which the result check's ports call and no
endpoint does, returns the account whole. Exports hold the answer's rows and no
account.

Two codes and one status are historical. `core.result.no_records` and
`core.result.nothing_to_judge` are produced by nothing and readable on runs
recorded before 2026-09-24, and the `no_result` value of a run's
`result_verification_status` column is likewise only ever written by such a run.
What a new run can carry is `confirmed`, `refuted` or `unverified`, plus null
where the schedule did not check it.

The verification request's `flowShape` now gives each step its bounded label
and the same screened authored parameters the repair context receives.
`parametersWithheld` names dotted paths whose original value was removed or
transformed. There is no flow-wide byte budget, so `flowParametersWithheld` is
set only on summaries written before 2026-09-30. `loop_verification` also
receives the conversation and per-step record counts, and result data is every
record set, column and stored row the run kept, screened for the domain's
denied keys and credential-shaped values but not sampled or cut to a size.

A payment card number counts as credential-shaped (t728,
`runtime/llm/harness/evidence-screen.ts`): a run of 13 to 19 digits, plain or in
the usual groupings (Diners' 4-6-4 included), whose first digit is 2 to 6 and
which passes the Luhn check. `screenAutomationStudioLlmEvidence` reports
`secretShaped: true` for one in a value or a key, so every screen that acts on
`secretShaped` -- a request's failure evidence, explored packets, result
summary, recovery context and loop evidence refused whole with that slot's
preflight code, situation state, repair contracts, result rows and summaries,
replay cells and thrown text dropped or withheld -- now treats a card number as
a secret; a failed Luhn check, a timestamp, an order number, a SKU or a phone
number is not one. `automationStudioWithoutCardNumbers(text, marker)` (from
`fluxiq/automation`) replaces each card run with `marker` and keeps every
other character. A domain that would rather keep the rest of a string runs it
in place before the screen, as the web domain does with its withheld marker;
left to the screen, a card costs the whole value.

A web step's starting capture reuses the page the previous step ended on when no
other step started in between and that page arrived within 250 ms (t480); the
host may decline the offer and read the page again. Every step still carries its
before view, after view, diff, reset address and capture time, so nothing below
loses evidence; the reuse only removes the second full page read per step, which
measured about half of a trial run's capture time on lane C (run-mv5yaapy).

Each `flowShape` step also carries `changed`: what this run saw that step change
where it stayed, one entry per time it ran, in run order, taken from the
session's own in-memory trace (`stateRefs.stateDiff`) and never from a
persisted record. An entry is the domain's own `added` and `removed` view
lines, forwarded uncapped and uninterpreted; a run of the step whose diff
reports `documentChanged` (a new document, not an address rewritten in place;
a diff recorded before that word existed is read by `locationChanged`) carries
none, since the later steps and the end view (`endView`) say what the new page
shows. It is screened like the end view:
nothing without a denied-keys declaration, a diff holding a denied key or a
credential-shaped value is withheld whole, and locator-shaped runs are
redacted, each setting the summary's `withheld`. Run `run-muw5zv4m-52d83027`'s
judges, shown only status rows and a stale end view, refuted a playback that
had built exactly what was asked
(`runtime/result-verification/step-changes.ts`).

Each read of the Flow's own nodes also carries `narrowedBefore` (t482): every
step that acted on the page before that read first ran, in run order -- a
search, a site filter, a sort, an option chosen, a move to another page --
each named once by its nodeId, label, the control words it pressed or chose
(through `runtime/llm/model-facing/control-words.ts`, so nothing says how the control
was found, and none without a denied-keys declaration) and `effect`
(`new_page`, `same_page`, `already_shown`, or absent where the run recorded no
page comparison). A step whose page comparison says nothing changed, a skipped
step, a try that did not settle and another read are left out, and the read's
own paging runs after its first attempt, so it never names its own next page.
It exists because a page move carries no `changed` and the rows a site filter
removes never reach the read, so no condition's `leftOutOnlyByThis` can show
them: lane C rounds 10 and 12 (`run-mv5uu9g1-9d80deea`,
`run-mv62icw3-9118516f`) pressed a filter band narrower than the request's
bound, and every judge named it and said yes over 11 of 13 rows. The result
judge's instruction now carries the converse of its "no step that could have
narrowed" rule: a step whose words keep less than the request asks means asked
rows may be missing although none is listed, so the answer is no and the step
is named in `changed`; its example is of another kind of site. A judged
candidate trial's feedback carries the same list per read, with one sentence
saying what it means (`framework/automation-service/service/candidate-trial/reads.ts`)
(`runtime/result-verification/narrowed-before.ts`).

A narrowing step that chose one option of a named group also carries what it
chose and left out (t655, `runtime/result-verification/narrowing-group.ts`): `group`,
`chose`, `leftOptions` (every other option of the group still unchosen after
it, each with the count the page showed beside it before it) and `resultCount`
(`{ before?, after? }`). They come from the structured `groups` and
`resultCount` a domain puts beside each state snapshot's view, never from a line
of the view; the group is the one with exactly one option chosen after the step
that was unchosen before it, else the one option matching the step's control
words less a trailing count. Words are screened as the control's are, and
without a denied-keys declaration none is carried. An unsure call whose doubt
names such a step (its label, node id, group or option) as one the request does
not name, where the option's words pass the request-text test
(`runtime/result-verification/refuted-no/request-text-test.ts`), is marked `contradictedUnsure` with
`about: "narrowing"` (`runtime/result-verification/unsure-doubts/narrowing.ts`) and asked once more with
Core's words naming the request's words and the options the step left out
(`runtime/result-verification/unsure-doubts/recheck-words.ts`); its answer takes its place, so a yes
still needs two yeses. A doubt naming any step whose option is not the
request's own words stands, and a no is never asked again on this ground.

A read account reports an explicit extraction dedupe first, then the effective
`recordOutput.process.dedupe` where the domain moved collection processing
out of a one-page read. Its `dedupes` and `dedupeBy` therefore describe the
dataset operation even when the page request itself has no dedupe. With neither
declaration requesting dedupe, a recognized read reports `dedupes: false`;
`dedupeBy` is omitted unless screened keys are available. Page values are
never copied into it.

A read account also carries `leftOutTogether` (t655,
`runtime/result-verification/read-account/together-rows.ts`) where the read sent them:
each set of conditions (numbered from 1) with the rows that failed exactly
those, by label alone, screened as `leftOutOnlyByThis` is; a loop's passes add
up. The read account reads them from the extraction account's
`conditions.togetherRows` (`{ failed, rows }`, 0-based places), which
`framework/automation-service/service/summaries/extraction-summary.ts` builds from the domain's
`rejectedSamples`: a row with the same values after the alone lead of two or
more conditions' lists, said once and led by its label (a row after one list's
lead only is not said). A build test's replayed read carries them as
`readRows.leftOutTogether` (`runtime/result-verification/build-test/read-rows.ts`, said as `numbers`,
`conditions` and labels). With them a read's labels can name every row it saw:
t654's test of whether they do (`runtime/result-verification/refuted-no/record.ts`) counts them, `itemsSeen
= kept + Σ alone + rows left out together`, every one sayable, and their labels
join `seenLabels`. Where that listing is complete, the record says which sets of
conditions left a row out together (`together`), and t631's joint-exclusion
guard (`runtime/result-verification/refuted-no/advice-condition.ts`) refuses advice to remove several
conditions only where some row failed only named ones.

A step that runs per row names the rows it acted on (`rowsActedOn`) from the
session's trace, and the trace a run saves holds a `$datasetRow` marker where
each captured row sat. A marker is read back as the stored row it stands for
where the stored rows still stand in capture order -- an unprocessed set, or
one whose processing kept every row it collected and whose writing steps
declare no sort -- and is otherwise named by its place among the rows
collected, never sent as an empty row: lane D round 12
(`run-mv62icw0-070f88ad`) sent four `{}` rows (`runtime/result-verification/`
`captured-rows.ts`, `step-rows.ts`). A read condition that keeps only the rows
lacking what its own read finds (`is: absent` over a read no column makes) is
said by the words that read found on a row it left out -- `the item's text
"Accept" is absent (a row is kept only when it has no "Accept")` -- rather than
`the item's text is absent` (`runtime/result-verification/read-account/condition.ts`). And where a run
stored several record sets, Core's observation says whether they hold the same
rows, read by the columns every set stores (`; the same rows in each`, `; 6
distinct`), and the check's card says one answer once ("4 rows came back (the
same rows in both record sets)") instead of "in each of 2 record sets"
(`verdict.ts`, `check-words.ts`).

Both judges -- of a finished run and of a build's test -- also get `startView`:
the same view of the page before what they judge did anything, screened as the
end view is. For a finished run it is read off the session's trace (the first
attempt that saw the page: the page it left when it moved to another document,
otherwise the page it found), cut to the domain's declared view keys or, when
the caller names none, to the keys the end view holds. For a build's test it is
one look just before the replay, through the hook that takes the end view
(`runtime/llm/node-tools/dry-run-gate.ts`): the site as exploration left it. Each
judge's instruction says what it already shows (a count, a cart line, a
collected coupon, a chosen store) predates what is judged, and to credit an act
only where the two views differ on it or the act's own step shows it. Runs
`run-musp8nz1-dbd3905a`, `run-musq0b1m-0472cfa0` and `run-mux6pndp-16feb842`
read exploration's cart and coupon as the Flow's result
(`runtime/result-verification/result-summary.ts`, `runtime/result-verification/build-test/summary.ts`). No model
is shown a read condition's `testedLabel`, Core's own bookkeeping for which
rows it may flag: the judge's copy and the summary a result repair hands the
recovery model drop it (`runtime/result-verification/read-account/without-tested-label.ts`).

Four things about a read's conditions come from t574 (live run
`run-mv7vor5f-ea4d08b4`, where three of five subflow-trial verdicts were
wrong, two of them on exactly the right rows):

- **A read under Call Subflow is told by its own node.** A trial passes the
  called graph's nodes merged with the root's
  (`framework/automation-service/service/candidate-trial/frame-evidence.ts`). A finished run of a root that
  calls parts reads each Call Subflow attempt's graph through the run's own
  Subflow source, at the revision the attempt recorded. That source is the
  executor's `subflowGraphs`, which `runtime/service.ts` passes as
  `calledGraphs`. The graphs are keyed by that attempt's id
  (`runtime/result-verification/called-nodes.ts`). The part's read is then matched to
  its node in that graph. It is told by its counts alone in four cases: the
  graph is not the one that ran, it cannot be read, the node has another
  definition or condition count, or (with no called graph) the root frame ran a
  step of the same id (`runtime/result-verification/read-account/accounts.ts`). Value readings use the very
  node the account was told by.
- **One index per condition.** Every condition carries `number`, its place in
  the authored `where` counting from 1. Core's lines, the recheck, the repair's
  findings and the builder's trial feedback all name it `condition N (wording)`
  (`runtime/result-verification/read-account/condition-name.ts`). A witness under a condition drops the
  domain's 0-based `conditionIndex`.
- **Core settles rows a numeric bound left out.** Take a condition that
  compares only numbers. A row it alone left out is settled where its tested
  value reads as a number that fails the bound by the domain's own semantics
  (`runtime/result-verification/value-readings/settled-rows.ts`). The condition then carries
  `leftOutSettled` and a `settled` sentence. A yes need not quote the request
  beside those rows, but it quotes the request's words stating the bound once,
  in or beside a sentence naming the condition (`runtime/result-verification/request-rows/unquoted-rows.ts`).
  Rows left out by text or presence conditions, and rows stating no number,
  are still quoted row by row.
- **A presence test says both sides.** A presence test is `is: present` and
  nothing else. It carries a `presence` sentence: its read found a value on
  every kept row, with one such value, and none on each row it alone left out.
  Each of those rows is written `label — column: (no value)`
  (`runtime/result-verification/read-account/presence.ts`).

A yes's quotes are paired as written. An empty `""` is a quotation of
nothing, and no sentence breaks inside a quotation. A quote in the sentence
beside a row counts only when that sentence names no row of its own.

A `does_not_answer` verdict carries
`automation-studio.result-repair-directive.v1`: Core-authored coded findings and
fix lines, plus optional screened judgement fields `expected`, `observed`, and
`advice`, with a `withheld` flag. The structured directive reaches the synthetic
failed attempt and recovery context independently of the 1,024-character
failure prose. Persisted result records keep Core's bounded facts; arbitrary
provider prose is not persisted as repair authority.

**Which refusal goes where** (`AUTOMATION_STUDIO_RESULT_REAUTHOR_CODES`,
`runtime/adaptation/recovery/refuted-result/reauthor.ts`; its test holds the list to
the codes `result-verification` writes). A ladder patch can reroute, call a recovery
Subflow, or run steps before a node, and the node then runs as authored. It cannot
add a missing step or change what a step reads and stores, so every refusal that
asks for one of those takes the re-author route, under the same purse and attempt
limits. The ladder follows only a re-author that ended before its first decision.

| Code | The run | Goes to |
| --- | --- | --- |
| `does_not_answer_request` | fails | Re-author |
| `computed_fact_failed` | fails | Re-author |
| `every_record_refused` | fails | Re-author. A read never reaches it: its capture fails at the step, `record_output.records_refused`, and the result check is not asked |
| `required_values_missing` | fails | Re-author |
| `requested_output_missing` | fails | Re-author: the one `unsure` that carries evidence, a run that stored none of the records its build declared it owes |
| `verdict_absent`, `verdict_unavailable`, `unreadable` | fails | No repair: nobody judged the result, so a change would rest on nothing |
| `verdicts_disagree`, `refutation_unconfirmed`, `refutation_contradicted`, `refutation_unsupported`, `exclusion_evidence_missing`, `change_not_proven`, `build_yes_disagrees`, `yes_citation_refuted` | keeps its status, recorded unverified | No repair |

`verdict_unsure` is the first of a pair of calls and is never a run's last word.
A run with no project or Flow in hand has nothing to re-author and goes to the ladder.

**A read whose every row its own schema refused** fails at its step
(`record_output.records_refused`), so no result check sees it, and the failed-step
re-author takes it, under that route's limits and the same check before the build.
Its category, `output_not_observed`, reads to the ladder as a wait, but a wait reads
the same rows. An in-run repair may still replace the read where the run can hold,
and it is asked first. Rows are refused because the step brought back something other
than what its fields say, so the fix is a different read or fields read from the right
place; the build is told never to drop or loosen a field the request needs. The site's
rows may really not hold it. The build then ends `not_doable`, and the person is told
plainly: "every row it read was refused by the fields this Flow stores, and the repair
found no way to read them that fits."

### A repair is accepted only after a whole run judged success

The user's rule (2026-10-02): a repair loop may run part of the Flow to test
it, but the Flow must run whole from its start and be judged a success at least
once, on the Flow as it finally stands, before it is accepted; an edit after
that run needs another. The two repair paths stand differently against it.

**Re-author: holds the rule.** A run refuted as not answering the request is
handed to the build's own loop as an extend build seeded with the Flow it ran
(`runtime/adaptation/recovery/refuted-result/reauthor.ts`), and so is an "improve" from
the chat. That build finishes only on a judge's `yes` about a test of the very
Flow it finished with, and steps carried from the stored Flow must be rerun
live before that test can run (`llm_evidence_loop.full_run_required`); see
[A whole run judged success, on the Flow as it stands](automation-studio/llm-flow-bootstrap.md#a-whole-run-judged-success-on-the-flow-as-it-stands).
The re-author approves and applies the adaptation only when its build
finished, so the Flow on disk changes only after the re-authored Flow, carried
steps included, ran whole and was judged. A rerun keeps the node id of the
carried step it replaces (`standsFor`) and its `metadata.routeSignatures`
where it recorded none. Inside that build the model can run part of the Flow
with `core.run_flow`. An applied extend still cannot be reverted: it overwrites
the Subflow graph it was given and records nothing to put back.

**The patch ladder: open.** The recovery ladder's exploration has no draft, so
it is not offered `core.run_flow`, and a runtime patch is still trial-run from
the changed node (`runtime/adaptation/flow-change/trial.ts`, `startNodeId`) and, where the
promotion gates pass on that succeeded trial, applied mid-run by
`maybePromoteRuntimeAdaptation` (`runtime/service.ts`) before the run resumes
and before its result is judged. Meeting the rule there needs two changes not
yet made: an executor stop node (`stopAfterNodeId` on the graph execution
options, ending a run `succeeded` after that node without following its edge)
behind a ladder `core.run_flow` that runs the run's current Flow from one node
to another with the values the run holds there; and an apply deferred until the
run that trialled the patch finished whole from its start and its result was
judged to answer the request. In the shipped app automatic promotion applies
nothing (see [What the shipped app reaches](#what-the-shipped-app-reaches)), so
this matters for a host that turns it on.

### The standing authorization, for runs nobody is watching

There is none any more. A Flow-scoped standing authorization once let a run
with no caller have its result judged, or repair itself, on a person's key: it
was granted through `update-flow-settings`' `resultCheckAuthorization`, stored
under `trainingModeSettings.resultCheck.authorization`, and redeemed through
Secret Keys' `standing` principal. Only `runRuntimeSession`'s adaptive run
redeemed it, and that run went (t1114 B8b), so the grant, its redemption, the
host's provider resolver and the stored-record reader went too (t1114 B16).

Today every model call is paid for by an authenticated caller's authorized key,
and a request with no caller resolves no provider. `update-flow-settings`
ignores a `resultCheckAuthorization` it is sent, never refusing the request; a
Flow that stored a record keeps it as metadata nothing reads; and Secret Keys'
per-use authority refuses a `standing` principal outright
(`programs/_shared/key-access/authority.ts`). The schedule's settings and
defaults (`runtime/result-verification/check-schedule/`) stay for the panel's
settings view, which shows and edits them.

Whichever way a run's calls are paid for, they are made one at a time, and
each releases the key afresh through its own one-use Secret Keys authorization.
Every request carries at most the model's context window (1,000,000 total
tokens) and a finite per-call timeout and cost ceiling, and the run ledger
reserves the request's own measured size and price before dispatch and
charges it what it reported using, or its worst case when that report is
missing or inconsistent. Cancellation, the run's abort signal, the recovery
deadline, or service close aborts the call in flight. No password, PIN, or
provider plaintext is retained or persisted.

Recordings remain immutable evidence when users choose to provide them, but
they are no longer the required center of Flow creation. Text description and
scoped instructions are first-class inputs. Adaptations are the approval and
audit surface for generated edits, new subflows, router changes,
expectation/action-target changes, and runtime learning; they are not
generated directly from recordings.

The first public contracts for this direction live in
`flows/authoring/model/flow-adaptation.ts`. They are additive and do not change existing Flow
execution semantics. Compatibility policy and recording-flow proposal artifacts
remain available internally while adaptation records become the long-term
review/audit surface.

### Router Runtime

The first execution layer for an expanded Flow is its router. The router
receives the Flow ID/version, run inputs, current state summary, available
subflows, route rules, fallback configuration, and adaptation policy context.
Rules are sorted by explicit order and ID, disabled rules are skipped, and
missing subflow targets produce deterministic diagnostics.

Router conditions are intentionally conservative. They evaluate explicit
condition primitives against `inputs.*` and `state.*` paths for equality,
existence, numeric comparison, text containment, regex matching, boolean
checks, and normalized text comparison. Operators that require transition
history fail closed until divergence detection provides that history.

*History (t1114 B8b): `runRuntimeSession`, the adaptive run this and the later run passages describe, is
gone with its run repair, result check and in-run repair; a run is a FluxNode run. The passages that name it
are kept as the record of what it did.*

`state.*` is what the host observes where the run starts, not what a caller
passed. Before routing, `runRuntimeSession` asked the bound host runtime's
optional `observeRouteState` for the state (`framework/automation-service/route-state/`), but only
when an active rule reads a `state.*` path; keys the host returns replace the
same keys in a caller's `inputs.state`. A host declares the paths it fills in
`routeStatePaths`, so a model can write a condition on a path that is absent
right now. The decision record keeps each rule's verdict, the matcher's reason
(which names the path and the test, never a value read), and which state paths
were read and whether the host observed them; the observed values themselves
are never stored.

A model-authored Router always carries conditions. In the Flow script a route
is a block -- `subflow <label>: <situation>`, one or more `when: <condition>`
lines, its steps, `end` -- and the steps outside every block are the fallback.
Core reads each `when:` line into an `AutomationConditionExpression`
(`runtime/flow-authoring/bootstrap/authoring/condition.ts`) and derives rule keys, order,
ids and wiring. Plan validation (`runtime/flow-authoring/bootstrap/plan/route-validation.ts`) refuses a rule
with no condition (`bootstrap.route_condition_missing`: it would always hold,
so nothing after it could run), two rules testing the same thing
(`bootstrap.route_shadowed`), a condition the router cannot evaluate, and a
Subflow no entry route, fallback, registered recovery handler or transitive call
from one of those roots reaches (`bootstrap.subflow_unreachable`). Helper graphs
do not need their own Router rules. Candidate calls must name a literal key
declared in that same candidate (`bootstrap.unknown_call_target`); call input
bindings remain available. Disconnected helper components cannot make themselves
reachable by mentioning each other. This static traversal terminates cycles but
does not replace runtime recursion limits or prove that every applicable entry
case executes correctly. Distinct overlapping Router conditions retain their
ordered semantics; validation does not run a general condition solver.
Candidate creation trials select an entry from fresh observed state and run
its exact unapplied topology. Call Subflow loads only clone-bound, owned sibling
graphs from that candidate; accepted graphs and caller invocation overrides
cannot substitute. Each invoked graph keeps its own authored failed-route
budget with no model or patch allowance. Child read/act/step evidence is
attributed once per invocation, and learned paces bind to the called graph
and node. This selected-path receipt does not establish alternate-entry
coverage or safe whole-topology held re-authoring.

A Flow build is shown `flowBootstrap.routing` (`runtime/flow-authoring/bootstrap/plan/routing-context.ts`): how
the router decides, the Flow's current structure, every path a condition can
test with its description, and the distinct states the host observed -- where
a run starts, then after each exploration step -- screened with the domain's
denied evidence keys, with credential-shaped values left out.
A build learns those states from its own calls. An execution result may carry
`routeState`, the route state of the page the call left, which the web domain
projects from the capture the call already took exactly as `observeRouteState`
projects a fresh one; the build routing (`framework/automation-service/route-state/build-routing.ts`)
records it from every call it is handed, dry-run replay steps included, and
before a decision records the newest call's state when a call ran since the
last one -- Core's own notes and a shifting window record nothing. It asks the
host for a capture only when the newest call carried none. An evidence-guided
build takes the start state from its opening call -- the free first look, or,
for a build told where its Flow starts, the arrival there that the loop makes in
its place (`automation-studio/llm-flow-bootstrap.md`, F31) -- captured right after it only when
that call carried none; a build that writes its Flow in one reply
observes the start before anything runs.

A draft step that repeats a span over a list
(`runtime/flow-authoring/bootstrap/authoring/draft-routing.ts`) is wired through
`builtin.control.for-each`: the list step's array output goes to For Each's
`items`, and For Each's `item` output (which declares `multiple`) goes to every
step of the span whose node declares an input `item`. A node that can act on
"the current row of an enclosing loop" declares that input as
`{ id: "item", valueType: "any", role: "data", required: false }` after its
control input `in`, and receives each pass's row as `inputs.item`. A span that
repeats while a check holds has no rows and gets no `item` edges. A do-while
repeat (`repeat {through, while, most}`, used to page a list: read, Next page,
again while Next page moves on) is wired through `builtin.control.repeat`
instead: the span runs, its last step's `success` goes back to the loop for
another pass, and its `ended` route or Repeat's `done` after `most` passes
leaves the loop (`automation-studio/flow-authoring.md`). A loop that stops
getting anywhere fails its step for repair. The assembler
reaches a `role: "data"` input only through a branch that names it; an edge
that names no port never falls into one.

When a canonical Flow has a saved router, `runRuntimeSession` evaluates the
router before graph execution. A matching route executes the selected subflow's
`graphFlowId` through the existing canonical Flow executor. The selected graph
must carry the current `subflow_graph` representation marker and matching
parent Flow/Subflow ownership metadata. A missing, unrelated, or unreadable
graph fails closed; runtime never substitutes the parent Flow.

Current documents carry `metadata.flowRepresentationVersion = 1` and one of
three Core-owned representation kinds:

- `orchestration` is a top-level Flow. It owns Router and Subflow resources and
  cannot persist graph nodes or edges.
- `subflow_graph` is a dedicated graph Flow owned by exactly one Subflow. Its
  parent Flow ID, Subflow ID, and Subflow row must agree before graph mutation
  or routed execution.
- `legacy_single_graph` is a bounded compatibility representation for artifacts
  that already contained a parent graph before this invariant, or that entered
  through the explicit legacy migration path. It may still execute directly,
  but the run records `flow.legacy_single_graph_execution` diagnostics.

New unmarked documents are classified as `orchestration`; callers cannot opt a
new Flow into legacy behavior by supplying metadata. Pre-invariant, unmarked
documents with an existing graph are classified as legacy so upgrades do not
destroy working data. A pre-marker Subflow graph remains readable only when its
`subflowGraph`, parent Flow ID, and parent Subflow ID ownership triple is
complete; partial or contradictory ownership metadata fails closed.

Public saves cannot downgrade a legacy graph to `orchestration`. The internal
visual migration creates or reuses a dedicated primary Subflow, copies and
verifies nodes, edges, evidence, and execution defaults, installs and reads back
the Router fallback, and only then clears the parent graph and execution
defaults. The `migrate-legacy-flow-representation` endpoint (an authoring call; no PIN) gives
non-editor automation the same verified transition for one caller-specified,
existing owned Subflow; it requires `flows.write`, refuses mismatched ownership
or graph content, and returns the migrated parent Flow, Subflow, and graph Flow.
Repeating it against the same valid orchestration target is idempotent.
Code-owned legacy Flows require an explicit source migration before this
conversion, so no partial Router/Subflow state is written. Once upgraded, the
parent cannot return to a direct graph representation.
Route decisions are persisted in Flow run detail. The record includes selected
rule/subflow, rejected rule IDs, fallback use, decision time, evaluation count,
and optional reroute source metadata. The summary index stores only counts and
navigation fields; users open a specific run detail to see the full route and
subflow boundary trace. Route-decision, Subflow-entry, and action-attempt
summary counts are derived from that completed detail and must match it.

Runtime action attempts now carry deterministic transition comparisons before
any LLM diagnosis is considered. Each attempt records expected transition
hints, actual status/route/output/effect data, a normalized comparison status,
and a compact diff summary. Failed attempts pass through the recovery ladder in
priority order, cheapest first and the model last: skip the node whose recorded
state already holds, wait for the recorded state and attempt again, clear known
interference and attempt again, attempt the node again, the configured
failed-route path, an approved runtime patch, a graph-local recovery reroute,
then the LLM diagnosis fallback. The LLM diagnosis rung is
offered only when the run's training behaviour allows the LLM
(`allowLlmDiagnosis` on the graph options, set from `invokeLlm`); with the LLM
off, a failed node with no deterministic recovery ends `exhausted`. Recovery budgets can cap
recovery attempts per subflow, reroutes per run, and
adaptation/LLM attempts per run; exhausted budgets produce terminal failure
metadata instead of looping. An LLM attempt is one recovery, not one provider
call: the calls inside it are bounded as described in
[Iterating adaptations and their bounds](#iterating-adaptations-and-their-bounds).

**Defensive dispatch is on by default, and each rung is consumed as it runs.**
`executeAutomationStudioNode` is the single dispatch seam for built-in,
output-dispatch, native, and composite nodes. A thrown value is classified into
a failed attempt instead of escaping the graph run. The policy reads structured
producer failures, classified throws, and bounded legacy result messages;
honours bounded retry hints; and records every absorbed or refused assessment in
the run's defence ledger. One wait is at most 30 s. Past an arrival's allowance
(60 s, scaled with the node's own attempts) or a figure the run states for itself
the last wait repeats, and a figure the run states for one node is shared over the
retries left, so no attempt is made at once and none is taken away.

A node that fails may still be attempted again without anyone opting in: the
first attempt and three retries, at 250 ms, 1 s and 2 s
(`AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY`; the user's rule of
2026-10-07, t355). That default is a floor, on every path: a saved Flow's
playback, a build's candidate trial (which ran each step once before t355),
and a node a domain runs outside a graph run while a build explores or tests
its draft, which goes through `automationStudioDispatchWithNodeRetries`
(`engine/automation/outside-graph/`) under the same policy and the same
act-twice gates. A node's `parameterValues.retry` or `metadata.retry`, a
`builtin.timing.retry` node guarding the branch, a Flow's `metadata.retry`,
or the run's own `retryPolicy` may raise it, and `maxRetriesPerAction` caps
what they ask for only above it; nothing lowers a node below four attempts.
A declaration may ask for at most 101 attempts
(`AUTOMATION_STUDIO_MAX_DECLARED_NODE_ATTEMPTS`, the `retries` setting's own 100),
as a safety bound: more is refused in plain words where a Flow is saved, imported,
patched or authored by a model (`flows/executable/validation/retry.ts`), and a
stored one is held to it where it is read. The waits are a rule, a base and how it
grows, never an entry per attempt. A new Flow's settings store no retry count.
Retryability and failure
stage are evidence, not sufficient authority to repeat an action.
`verification` and `confirmation` no longer prohibit retry by stage alone:
Core asks whether the node could act twice. Read-only or positively non-acting
work may repeat; an ambiguous mutating or destructive action is refused unless
the node positively declares repetition safe. A terminal non-fatal failure may
also be continued past when the Flow or node policy says so. The defence ledger
records whether Core retried, continued, or stopped; it does not claim that
every failure is swallowed. Each deterministic ladder rung leaves the candidate
list once it has run, so an already-consumed deterministic answer does not
suppress escalation forever.

**Stale target re-acquire** (the user's rule of 2026-10-28, t786;
`framework/automation-service/executor/target-reacquire/`). A step whose target came from an
earlier step finds it again from that step instead of spending its last retry
on a stale binding. Its lineage is derived from the graph each time
(`automationStudioTargetLineage`, never stored): `row` when a For Each pass
hands it the row (an `item` edge, or a binding onto `item` inside the loop's
body; the innermost loop wins) of a list another node answered, `output` when
a parameter is bound to another node's output (`$node.<key>.<output>`, an
element-target parameter first). Immediately before the attempt
`automationStudioReacquireBeforeAttempt` names (attempt 4 of 4, the last of a
Flow with fewer), once per arrival, and only after an attempt that lost its
target without acting (`automationStudioStaleTargetFailure`: a missing,
ambiguous, stale, detached or renumbered target, or, since t968, an act that
certainly changed nothing (`certainNoEffect`), which may have pressed an inert
copy of the item; never an `ambiguous` effect,
an effect check that answered `landed` or `unknown`, or an act the
completed-act ledger holds), the graph run (`engine/automation/step-loop/arrival.ts`):

- asks the host's `returnToSourcePlace` whether the page is still where the
  source ran (missing: `same_place`; a throw: `unavailable`);
- re-runs the source once, internally, and only when it states it reads
  (`automationStudioReacquireSourceReadOnly`: `effect: "observe"`, nothing
  marks it acting, no declared consequence). The re-run is not an attempt of
  the run: it is not traced, announced, numbered, saved to a dataset or
  counted toward the node's attempts, and it writes nothing into the run's
  values, variables or loop places;
- offers the host's `reacquireTarget` the stale value and the fresh
  candidates (the whole fresh list for a row, never For Each's
  `stopAfter` slice), which answers `found`, `gone` or `unmatched` by the
  item's identity in its medium, never its position or handle.

`found` rebinds the rest of the pass's row (`item`, `<loop>.item`) or lays the
fresh value over the bound path for this node's remaining attempts, and the
attempt that follows -- the retry the policy already had -- runs on it.
`gone` synthesizes that attempt without dispatching, failed under
`executor.target.gone` (`AUTOMATION_STUDIO_TARGET_GONE_CODE`, not retryable,
unacted): it skips state routing, takes the normal failure path (On Fail, the
failed route, the continuation), and no in-run repair is asked for it.
`unmatched` (a throw or a malformed answer included) and `unavailable` (a
source that acts, no matcher, no stale value, an unreachable place, a failed
or empty re-run -- never proof the item is gone) leave the attempt on its old
binding. The attempt carries `reacquire` (`AutomationStudioTargetReacquireRecord`),
and the chat gets one `reacquire` recovery row: succeeded on `found`, failed on
`gone`, in Core's words naming the source step by its label at most. Outside
a graph, `automationStudioDispatchWithNodeRetries` takes the caller's
`reacquire` callback under the same predicate and attempt: `found` swaps the
dispatch for the remaining attempts, `gone` ends with the caller's answer, and
the outcome says which (`reacquire`).

Targets without source-node lineage use the separate optional
[source-less identity recovery](automation-studio/source-less-target-recovery.md)
path since Core 0.20; source-bound recovery above retains precedence.

**Waits, retry waits and pace** (since t378; `engine/automation/pacing/`).
Retry waits, pace waits and Wait pauses share one wait,
`automationStudioRunWait`, which ends at once when the run is aborted.

- **A Wait node pauses and the run goes on.** A node that answers `waiting`
  with a numeric `outputs.durationMs` and no ask to a person -- the
  `builtin.timing.wait` node -- is a timed pause (`timed-pause.ts`): the run
  sleeps the duration, held to the attempt's deadline, the region's remaining
  time and the signal, and the attempt settles `succeeded` with `pause:
  { requestedMs, waitedMs, bounded? }` and continues down `success`. Before,
  the run ended `waiting` on it with nothing parked. Anything else that waits
  (an approval, any ask) parks as before.
- **A retry wait credits the time already passed.** A failure's wait hint
  (`retryAfterMs`, a `retry-after` header) is counted from when the failure
  settled, not from when the retry was decided, so a slow snapshot between the
  two is not waited again (`engine/automation/defensive/credited-hint.ts`, in whole tenths of a
  second). The wait is still at least the backoff table and still bounded;
  the retry record carries `hintedWaitMs` and `creditedMs`. Its recovery
  words say the site asked FluxIQ to slow down and how long it waits before
  pressing again.
- **Pace.** A Flow node's `metadata.paceMs` (a positive integer) is the least
  time between two starts of that node within one run
  (`pace-metadata.ts`, `pace-keeper.ts`). The executor holds an arrival at
  the node until the pace has passed since its last start, on every path
  (playback and a build's trial alike); retries of one arrival are not paced,
  since their own wait already honours the hint. After an attempt whose
  failure carries a wait hint, the run raises that node's pace to the spacing
  the site's limit allows, never to the one hint alone (t485): a hint is how
  long until the site lets one more act through, not a spacing that holds. The
  spacing is the one this run's own starts of the node and the refusal imply
  (`sustainable-pace.ts`), for a limit of N acts in any window W: if the window
  held the last k acts the site let through, W is when the hint says a place
  frees less the k-th latest of them; each k that every let-through act is
  consistent with is tried, and the widest W / k is kept with a tenth's
  margin, so the true spacing is never undercut by what the run itself saw.
  The hint counts from when the refused attempt settled
  (`engine/automation/step-loop/failed-attempt.ts` passes that time), not from after its
  after-action snapshot. A limit the page states is not read: no record
  reaching Core carries one (a failure record carries only `retryAfterMs`, a
  closed layer only its kind and way out), and Core parses no page wording,
  so refusals are the one source. A rate limit without a wait hint (a failed
  attempt's `obstruction` of kind `rate_limit`, or a cleared `rate_limit` layer
  on any attempt) raises the node's pace to `min(60 s, max(1 s, ceil(pace *
  1.5)))`, never below an authored pace (`engine/automation/pacing/rate-limit-pace.ts`,
  `learnUnhinted` in `pace-keeper.ts`); a stated wait (`retryAfterMs`, a
  transport hint) goes through the learning above. Only when no earlier start explains the
  refusal (the node's first act refused) does the pace rise to the hint. Each
  further hint grows the pace by half again at least, up to
  60 s (`AUTOMATION_STUDIO_MAX_LEARNED_PACE_MS`); an authored pace is never
  lowered. Each attempt records `pace: { inForceMs, waitedMs, raisedToMs? }`
  and the trace lists each paced node under `trace.pace`. A candidate script
  writes the pace with `repeat pace:`, Core itself writes the pace a trial
  learned as the step's `paceMs` at the next submission
  (`runtime/flow-authoring/bootstrap/learned-paces.ts`), and promotion keeps a pace a trial
  learned ([LLM Flow Bootstrap Contract](automation-studio/llm-flow-bootstrap.md#script-statements-a-candidate-may-write)).
- **A passed trial the site asked to slow down completes only once the Flow
  answers it** (t485; `runtime/flow-authoring/bootstrap/candidate/trial/gate.ts`). A
  trial met a slow-down when its feedback has a step whose `absorbed` entry
  carries the wait the site asked for, a step `interruptions` entry of kind
  `rate_limit`, or a learned pace under `paces`; other layers the run closed do
  not count. The Flow answers it when some node's pace reaches the pace the
  trial learned for that step (else the longest wait asked), and, when the
  notice's way out was named (`wayOut`), when it also holds a wait run only
  after an optional step, joined back into the pass, or a handler. Until then
  the yes answer names what to add under `slowDown` in place of "Complete
  now", and completion is refused `candidate.trial_slow_down_unhandled`.
- **A reworded resubmission costs no trial** (t485;
  `runtime/flow-authoring/bootstrap/candidate/unchanged-submission.ts`). A candidate
  that differs from the last accepted revision only in display words (the
  Flow's, its rules' and blocks' names, step labels, a record output's
  `label`) is refused `candidate.unchanged_submission` with `reworded: true`,
  and that revision stands with its own names and its trial. A changed
  record-output `datasetId` is a real change: it decides where results are
  recorded.
- **The model always sees its latest accepted script** (t498;
  `runtime/flow-authoring/bootstrap/candidate/authoring-loop.ts`,
  `runtime/llm/context-window.ts`). Every decision is a fresh request, so an
  accepted `core.submit_candidate` result carries the whole `script` (or
  `plan`) it accepted, with `scriptIs` naming it the current Flow by revision
  and digest. A refused submission made after an accepted one carries
  `current` (that revision, its digest and the call holding its script) and a
  `scriptIs` saying its own script, `diagnostics.previous`, is refused, no
  revision, and superseded by that revision. In what a decision is shown,
  every submission older than the newest accepted one has its script, label
  and `previous` replaced by `supersededBy`, naming the next accepted
  submission after it, so one script is current and a stub never changes once
  written: the request changes only when a new revision is accepted. Live run
  `run-mv6ff44s-01def7f6` had only a refused script in context, called "the
  script you just sent", and resent it three times after a later revision was
  accepted; no refusal text says "you sent" any longer.
- **A record output that replaces its rows inside a loop is refused** (t498;
  `runtime/flow-authoring/bootstrap/script-statements/record-replace-in-repeat.ts`,
  asked by `runtime/llm/harness-options/bootstrap-completion.ts` after registry
  validation). A step on a cycle through a Repeat or a For Each whose record
  output says `writeMode: replace` is refused `record_output.replace_in_repeat`
  at that step: the run dataset store deletes the run's rows on every replace
  batch (`framework/persistence/automation/project/run-dataset-store.ts`, `appendBatch`), so each pass
  would overwrite the last. Flows a person saves are not held to it.
- **A trial's reads say how their paging ended** (t498;
  `framework/automation-service/service/candidate-trial/feedback.ts`). Each read that paged carries
  `pagesRead`, its `stop` word and `paging`, the sentence its judges were
  shown, and the feedback's `pagingNote` (and a split's `readings`) says that
  record stands against a reading about pages.

**A lasting act is checked, never blindly repeated** (the user's rule of
2026-10-07; t359). One owner decides it for every path, graph or not:
`automationStudioAssessAttemptFault` (`engine/automation/defensive/assess.ts`),
with what makes an act lasting in `engine/automation/defensive/lasting-act.ts`.
A node's act lasts when either source says so:

- **the node**: it is marked as acting on the world
  (`automationStudioNodeMutates`, for example `metadata.effect: "mutate"`), or
  the step it was built from declared a lasting consequence
  (`metadata.declaredConsequences` holding any class; `[]` means none and does
  not count). `AUTOMATION_STUDIO_DECLARED_CONSEQUENCES_METADATA_KEY` is the one
  definition of that key, which `runtime/flow-authoring/bootstrap/adaptation.ts` stamps.
  A Flow's web node carries no effect metadata, which is why the declaration
  and the producer's statement matter;
- **the producer**: the failure record says `effect: "ambiguous"`, meaning the
  act was made and only its answer is missing. The web domain states this on
  its committing actions (a click, a key press, a dialog answer, typing that
  sends its form) and states `effect: "unacted"` when the failure shows nothing
  was dispatched, including a send its extension says the browser refused
  before it reached the page (t361). It states nothing about any other action
  and leaves its record's `retryable` as the code has it, wherever the failure
  was found, so a field whose read-back does not match or a tick that did not
  take is made again like any transient failure (t361; t355 had cleared
  `retryable` for those at verification and confirmation).

The failure contract additionally accepts `certainNoEffect: true` only on a retryable record with `effect: "unacted"`; any other combination is rejected by the parser. This producer statement means the observed settled state proves no effect, rather than merely that dispatch failed. On graph and outside-graph paths, these attempts keep the first attempt plus three retries, including lasting nodes; each retry after confirmed no effect carries `retry.repress: true`. A later uncertain or already-landed effect still prevents another act. After all four attempts fail, default continuation stops the run for both explicit mutating metadata and declared lasting consequences. Authored failure routes, lifecycle handlers and explicit optional/continue choices retain their existing precedence.

After any other failure, a lasting act keeps the first attempt and three retries only
when the failure shows the act did not happen (`effect: "unacted"`, or the
fault was found while resolving the target). Otherwise the retry is refused and
the assessment carries `actUncertain`: a graph run that stops on it says
`Outcome uncertain: ...` (`automationStudioStopMessage`), a Flow does not walk
past it (`continuation.ts`; a choice the author wrote down still wins), and the
ladder's wait and clear-interference rungs do not re-press it
(`engine/automation/recovery/run.ts`). An effect check that shows the act landed makes it count as
done: on the graph path that is the existing `skip_satisfied_node` rung (the
expected state already holds); outside a graph it is the optional `checkEffect`
hook of `automationStudioDispatchWithNodeRetries`, which answers `landed`,
`not_landed` (the act is made again, as `unacted`) or `unknown`, and the
outcome then says `lastingAct: "landed"` or `"uncertain"`. A command whose
answer was lost and whose client says it is still running
(`client_gateway.command_running`, the gateway's reading of a reconcile answer
`running`) is never made again while it runs, on either path and on any node, a
repeat-safe one included: its assessment always carries `actUncertain`, and its
effect check never answers `not_landed`, since what has not ended shows nothing
yet (`engine/automation/defensive/command-running.ts`). A check that shows it
landed counts it done; otherwise it is `unknown` and the run stops as Outcome
uncertain. A graph run's
effect check reads the node's expected state; a node that declares none (a step
written without `done when:`) is asked of the host's optional `actLanded`
(`engine/automation/defensive/host-act-landed.ts`, t430), which judges the act from the page and
answers `unknown` when the page cannot say. A lasting step without `done when:`
whose act answered **success** is held to the effect its build recorded
(`metadata.routeSignatures.effect`, t476): the route state is observed and the
host's optional `routeEffectSeen` asked, again until the node's wait ceiling,
and only its `not_seen` -- nothing the recorded act brought is on the page --
fails the attempt as `core.step.effect_not_seen` (`output_not_observed`, stage
`verification`, not retryable), a failure found after acting, so the act is not
made again and a trial does not report it among the acts it left
(`engine/automation/node-execution/recorded-effect.ts`). `seen`, `unknown`, no host, no
effect, or a failed observation leave the attempt as its act answered. Which acts commit is the producer's
statement (`effect: "ambiguous"`): a step's `consequences: none` never unlocks
a second act after one (Core 61f6adbf did so and was withdrawn in t430, because
a model under-declares). Nodes whose act does not last keep t355's retries
unchanged. A domain running a node outside a
graph describes it as its Flow node would be described: the web domain marks a
read `effect: "observe"` and gives a page-changing node only its call's
declared consequences, never a blanket `effect: "mutate"`, which would make
every page-changing node lasting and take typing's and navigation's retries
away (t361). It reads `lastingAct: "uncertain"` on its exploration and
test-replay paths and tells the model the step's outcome is uncertain and was
not repeated, rather than that it failed (reason `outcome_uncertain`, which a
chat card words as "FluxIQ couldn't tell whether it took effect, so it didn't
do it again", `ui/activity-action/failure-reason.ts`); it passes no
`checkEffect` there yet.

**A step that cannot run continues where the page is.** When a step of a run
cannot run, Core reads the page through the host and continues at the node
whose recorded pre-state matches, before any recovery rung or model call
(user, 2026-10-01 and 2026-10-02; t243). A step cannot run when its attempt
failed with category `target_not_found`, or when its readiness gate judged at
least one condition and the state did not hold (synthesized before dispatch as
`executor.ready_state.not_shown`). `target_ambiguous`, an action that ran and
failed, and a target covered by a layer (`unexpected_state` at stage
`execution`, which `clear_interference` owns) keep the ladder. The decision
(`decideAutomationStudioStateRoute`, `framework/automation-service/executor/state-routing/`) runs in
this order:

1. **Declared way on.** A sometimes-present step takes the way on the Flow
   itself declares, with no observation (the next paragraph). This is the case
   of the rule where the Flow already says where the page is.
2. **Candidates.** Every other node with a `before` signature in
   `metadata.routeSignatures` (`framework/automation-service/route-state/signatures/`). With none,
   and no effect of the failing step's own to test (step 3), nothing is
   observed and the outcome is `no_pre_states`.
3. **Observe, once,** the route state through the host (`observeRouteState`);
   a failure is `unobserved`. The host is asked for the Flow document's
   `flowId` and its `metadata.projectId`, else its `ownerId`, because a graph
   run is handed no project id. Then the **effect** case: when the failing
   step recorded its own `effect` and has a success edge, the host is asked
   whether the page already shows that effect (`routeEffectHolds`, over the
   route state itself, not a signature). This is the site having already done
   what the step does -- a store already chosen, behind the store picker the
   previous step opened (bigbox `store-remembered`). When it holds, the run
   goes on along the step's own success edge, forward, through the progress
   guard (step 6), with outcome `effect_holds`. When it does not, or the host
   cannot say, matching goes on with the same observation, signed through the
   host (`signRouteState`). The effect comes before matching because the
   matching rule refuses this case on purpose: the open picker is a layer, and
   layers must be equal, so no later step's pre-state matches -- a rule that
   must not be relaxed, or a popup hiding a step's target would match the next
   step's pre-state and skip the step silently. It is safe for out of stock:
   "Add to cart" is absent, but its effect (the "Added to cart" panel) is not
   on the page, the host's answer is true only on positive evidence (an effect
   that added nothing says nothing), and no later pre-state matches, so the
   ladder runs exactly as before.
4. **Match** each candidate's `before` against the page
   (`compareRouteSignatures`, structural equality without one). A node that
   already acted in this run (succeeded, not skipped) is passed over when its
   `after` also matches, because its effect still holds and running it again
   would repeat it, or when it recorded no `after`, because nothing shows its
   effect is gone. The failing node is never a candidate.
5. **Choose** the highest closeness, then a node reachable forward from the
   failing node (the page is already past it) before one reachable only
   backward (the page went back), then the nearest by edge distance, then
   document order.
6. **Progress guard.** The progress mark only grows: with a node that acts for
   the first time, a For Each item not reached before, a row the frame had not
   stored, or a state a loop had not been in, and never with a pass by itself
   (`engine/automation/progress/`, `automation-studio/flow-authoring.md`, "What
   progress is"). For each route target the run keeps
   the mark at its last route there and a count of returns: a route into a
   node whose mark has not moved since the previous route into it is a return
   without progress. Three are allowed
   (`AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT`); the fourth ends that run of
   the Flow `failed`, with a message naming the node, the count and why, and the
   Flow goes to repair. A handler's routes back to one checkpoint are held to the
   same tolerance (`step-loop/lifecycle/route-guard.ts`). Targets are
   counted apart, any progress resets a target's count, and the steps a run may
   take without progress still bound everything else.

**A step whose page never arose** (`state-routing/not-arisen.ts`,
`executor.state.not_arisen`). A step written on the page an earlier act brings
about, whose target is not found because that act did not run this time (it was
already done, or passed over), goes on by its declared way on instead of failing.
Whether it may be passed over is asked of what it declares, never of its verb
(t1073, live run `run-mwyfc9uf-215bbd84`). It lasts when it:

- declares consequences;
- carries permission consequences or an explicit lasting risk;
- is claimed by the plan for an asked act (`stepClaimsAct`);
- or acted with an effect earlier in the run.

Any other press is a navigation and is passed over. A drawer's "View cart" after
an Add that was already done is the case this rule exists for. Every web click is
floored `commit` so that it is not repeated after a lost acknowledgement, and that
floor alone no longer makes a navigation last. A lasting act is still never passed
over.

**Passing it over keeps where it went** (`state-routing/route-owed.ts`, t1083,
live run `run-mwz29d50-c3a32a9c`). That "View cart" is also the move to the cart,
which the steps after it were written on: passed over alone, the cart read ran on
the product page. So when the step recorded an effect, Core asks the host's
`reachRouteEffect` (`runtime/automation-host/contracts/route-reach.ts`) with it
before passing the step over. Core reads no address: the effect is the host's and
opaque, and the host answers in one closed word.

- `stays`: the effect moved to no other route (a drawer's Close, a cover's
  dismiss), so the step is passed over exactly as before. A host without the
  method, and a step with no recorded effect, read the same way.
- `already_there`, `pressed`, `went`: the page is on the route, already, by a
  control the page shows that goes there, or by going to the recorded destination.
  The step is passed over, and its attempt carries `skipped.reached` with that
  word, so a reader (the run detail, a replay's record) tells a routed step from
  one passed over as saved. The chat says how the page got there. A step passed
  over this way ends a chain of steps passed over as never arisen, because the
  page it brings about has come.
- `unreached`, a throw, or any other answer: the step is not passed over. State
  routing's other cases and the ladder take it, and a `none` record's reason says
  first that the page could not be brought to where the step went.

Reaching a route is a move, never a lasting act, so the run gate's already-done
and double-add guards stand. How a route is reached is the host's: a web host,
for one, reads it from the effect (the path shape, and the destination it signs
beside it, an address without its query and never in the step's identity), goes
on where the page already is, presses a visible link to the same route (a banner
or navigation link before one in the page body, one in a dialog or covering panel
last), or goes to the destination, and checks that the page arrived.

A routed attempt reads `status: "succeeded"`, `route: "state_routed"` and
`skipped: { reason: "state_routed", code, toNodeId, direction }`, with no
`failure`, `fault` or `message`; the chat says which step was passed over and
where the run continued, nothing goes on the defence ledger and no "Recovery
started" is posted. Every consulted attempt carries a `stateRouting` record
(`outcome`: `effect_holds`, `routed`, `no_match`, `unobserved`,
`no_pre_states` or `guard_stopped`; candidate and match counts; target,
direction and closeness)
and never a route state or a signature. The run detail's action attempt
carries it as `stateRouting` in closed words only
(`framework/automation-service/service/summaries/state-routing.ts`, t250): `{ outcome }` for `routed` and
`effect_holds`, beside the `skipped` mark that already names the destination;
`{ outcome, code, toNodeId }` for `guard_stopped`; `{ outcome, code }` for the
three outcomes that found no way on. `code` is the Core code that asked
(`executor.ready_state.not_shown` when the readiness gate did, else the
attempt's failure code); the record's reason sentence and counts stay on the
trace. With no way on, the record stays on the
failed attempt and the ladder runs exactly as before. Each failed attempt goes
through ask and park handling, the waiting status, state routing, the ladder,
the continuation rule, then failure. A model is called in the run, at the
failing step, and only on a true failure: when retries are spent and no On Fail
path, handler, state route or alternative moved the run on. Retries and planned
fails never call it, routing always precedes it, and the fix it writes is saved
to the Flow only after a judged whole run (see
[Repairing a true failure in the run](#repairing-a-true-failure-in-the-run)). Before dispatch, a readiness gate that did
not hold asks the same decision: a way on skips the dispatch entirely, and none
attempts the node as before, the dispatch reusing that decision if it fails as
`target_not_found`. Flows without pre-states (built before t243, recorded
Flows, nodes an extend re-seeds) keep the declared way on, record
`no_pre_states` without observing the page, and run the ladder as before; a Flow
gains state routing when it is next built or repaired
(`framework/automation-service/executor/tests/state-routing-run.test.ts`).

**Recovery traces (state-aware recovery, C11).** The attempt trace
(`engine/automation/contracts.ts`) explains what recovery ran from runtime
events alone, never from a model, in ids, closed codes and times:

- `framePath`: the invocation ids of the frames the attempt ran in, outermost
  first.
- `lifecycle`: the handler that ran at the attempt: its C3 `event`,
  `handlerId`, `occurrence` key, `conditionEvidence` (each `when` condition's
  `truth`, `evidenceRef` and `capturedAt`, never page text), the decided
  `disposition` (`resume`, `route` with its `checkpointId`, `resolve` without
  its outputs, or `unhandled`) and its `completionCheck`.
- `entry`: on a frame's first attempt, where it began: `default`, an
  alternative `entry` or a `checkpoint`, with `id` and the chosen `when`'s
  evidence.
- `failureClass`: what a failed attempt counted as: `true_failure`,
  `planned_fail` (a deliberate stop included), `retry`, `skip`, `state_route`
  or `uncertain`, mapped from the classifier's verdict by
  `engine/automation/lifecycle/failure-class-trace.ts`; a pending On Fail dispatch is never
  recorded.
- `stateRouting.refused`: every matched way on a safety guard refused (t387),
  as `{ toNodeId, guard, nodeId }` with `guard` `unbound_value` or
  `repeats_lasting_act`.
- `lifecycle.selection`: why this handler and not another, in plain words: its
  scope level, the scope order, and what nearer or earlier candidates
  answered. Handler ids, levels and truths only; it stays on the trace and the
  run detail does not carry it.
- `failureClass` is stamped only in a run with a Handler in scope, where the
  dispatcher classifies each failure. The counts every run reports come from
  its incident records instead (below), so a run with no handler still counts
  its retries, planned fails and true failures.
- `effectCheck`: the reconciliation of a lasting act whose outcome was
  uncertain, before any retry, route or alternative (C6 step 4): `landed`
  carries the run on as done, `not_landed` makes the act unacted, `unknown`
  stops the run as Outcome uncertain, with `checkedAt`. A missing
  acknowledgement is `unknown`, never `not_landed`.
- `repair`: the in-run repair a true failure asked for (C6 step 8): its
  `repairId` (absent when there was none), the `unit` it was for, and its
  `outcome` -- `held` (the fix was overlaid and the unit attempted again),
  `dropped` (that attempt failed too, the overlay was removed and the run
  ended) or `none` -- with a plain-words `reason`.
- A **Call Subflow** attempt (`builtin.control.call-subflow`, C1) names the
  sibling Subflow graph it ran, at the revision it ran, as `subflowTarget`,
  carries the child frame's trace as `childTrace`, and carries a
  `checkpointRoute` marker up through each calling frame when a handler routed
  to a checkpoint outside the child (C5). The graphs a run called are named in
  its `metadata.flowVersions` beside the Router-selected one.

The root frame's trace also carries what the run as a whole met:
`handlerExecutions` (every handler the run ran or refused, in order, whichever
frame it fired in), `lifecycleNotes` (plain words for what dispatch could not
do: a recovery Subflow that would not load, a host that could not answer a
fact, a route the run could not take yet), `incidents` (each recovery
incident of C7 with its origin, the handlers, routes and alternatives it ran,
whether it became a true failure, how it ended -- `ending`: `passed`,
`planned_fail`, `true_failure`, `uncertain`, `state_route`, `skip` or `ended`
-- and the retries it spent), `repairs` (the ids of the in-run repairs whose
overlay the run kept), and, at a frame's End, `successCheck`: what the graph's
`fluxiq.successCheck` answered, each condition's answer in order. A frame whose
success check is `false` or `unknown` fails with
`executor.success_check.false` or `executor.success_check.unknown` as its own
`failure`, and a Call Subflow attempt carries that failure as its own. The run
summary and detail carry `failureCounts` (`retries`, `plannedFails`,
`trueFailures`, and `repairedInRun`, the true failures a fix held in the run
took the run past), counted from `incidents` and `repairs` for every run
(`framework/automation-service/service/summaries/failure-counts.ts`). A run whose process ended under it is
`interrupted`, neither failed nor succeeded
([persistence](automation-studio/persistence.md)).

The run detail's action attempt carries `framePath`, `failureClass`, `entry`
and `lifecycle` as parsed from the stored trace
(`framework/automation-service/service/summaries/recovery-trace.ts`; a field outside the closed shapes is
dropped whole), and its `stateRouting` carries `refused` as `{ guard, toNodeId }`
only. Each handler execution is one `handler_execution` event on the run's
runtime stream, beside `recovery_attempt`: `executionId`, `handlerId`,
`event`, `framePath`, `nodeId`, `incidentId`, `disposition`, `outcome`
(`succeeded`, `failed` or `refused`), `startedAt` and `finishedAt`. The stream
store folds them into the run detail's `handlerExecutions`, written only when
a handler ran (`framework/persistence/automation/project/runtime-stream-store.ts`).

**A sometimes-present step that is not shown is skipped, not recovered.** A
popup, banner or consent prompt is only sometimes on the page, so finding it
gone is the page's state, not a failure (t174). It is state routing's first
case: before the fault assessment, the "Recovery started" activity and the
ladder, the decision asks `automationStudioAbsentStepSkip`
(`engine/automation/step-skip/absent-step.ts`) whether the failed node is
sometimes-present and its target was observed absent, and reads no page.
Sometimes-present is the optional shape a build writes (a `failed` edge into a
`builtin.control.merge` that the node's `success` edge also enters) or
`metadata.sometimesPresent === true`; absent is a failure of category
`target_not_found`, which is the host's own look at the page after its own
wait. On a skip the attempt reads `status: "succeeded"`, `route: "skipped"`
and `skipped: { reason: "target_absent", code }`, with no `failure`, `fault`,
`message` or `recoveryDecision`. No retry runs, no recovery budget is spent,
nothing goes on the defence ledger, and the run follows the Merge edge (or,
for a node marked by metadata alone, its `success` edge). The step's activity
row says it was skipped because what it acts on was not shown ("Skipped
“Not now”: it was not shown"). A skipped node whose own words (its saved
control's identity, else its label) name a lasting act -- collect, add, save,
send, move, and not a close, a decline or a cookie answer
(`framework/automation-service/executor/step-skip/act-not-done.ts`) -- is never passed over
silently: when it recorded its own effect the page is observed once and an
effect already shown goes on as `effect_holds`; otherwise the attempt adds
`skipped.notDone: true`, the run detail keeps it, the trial feedback says what
the step does was not done, and the row reads "Skipped “Claim voucher”: it was
not shown, so it was not done". Authoring refuses such a step as optional on
both paths (`runtime/flow-authoring/bootstrap/instructed-acts/optional-act-steps.ts` for a
candidate script, `step_is_optional` for a draft). A node that also declares a `readyState` is
observed first: when the gate judged at least one condition and the state was
not met, the same skip is taken with nothing dispatched, under the code
`executor.ready_state.not_shown`. A gate that judged nothing says nothing about
the page and the node is pressed as before. A straight-line node whose target
is absent goes on to the rest of state routing, and through the ladder when that
finds no way on. An optional node failing any other way (`target_ambiguous`, a
timeout, a target that is not actionable, an action that ran and failed) keeps
its retries through the ladder, and then the ladder takes the same way on
(`automationStudioOptionalStepWayOn`, `engine/automation/step-skip/optional-step.ts`)
whatever the recovery budgets say. Going on past an optional step is the Flow's
own path, not a recovery, so it spends none of the subflow recovery or reroute
budget (`engine/automation/recovery/` does not count it): a Flow with many optional
steps goes on past every one that cannot be done, and the budgets stay bounded
for real failures. A candidate trial reads the same rule, with budgets equal to
its written `on failed:` branches only (t371;
`engine/automation/step-skip/tests/optional-failed-route.test.ts`, `absent-step.test.ts`,
`runtime/flow-authoring/bootstrap/verification/tests/detached-execution.test.ts`).

**The recorded state is read while the Flow runs.** Every node a recording
proposal produces carries `stateLink`, `stateSnapshotId`, `stateRef` and
`recordedGapMs` in its metadata; the executor reads them
(`automationStudioRecordedState`) onto each attempt, so a diagnosis names the
snapshot the run was supposed to be standing in. `recordedGapMs` is how long the
recording waited between the entry the **previous candidate** was mapped from
and this one, on the monotonic clock: the gap between steps rather than between
timeline entries, because a node follows the node before it and the observations
in between are part of that wait. It is derived where the recording's clock and
the candidates meet (`recordingCandidateGapTracker`), travels on the proposal
candidate, and is written onto both the Flow node and a reviewed candidate's node
definition. The first candidate of a proposal has none; two candidates mapped
from one entry give the second a zero, which is a different fact from none and is
kept as one. A node that declares a `readyState` is gated on it before **every**
attempt, for at most `clamp(recordedGapMs x 2, 2 s, 30 s)`: the state arriving sooner
runs the node sooner, so a replay on a fast page is faster than the recording
that produced it, and the deadline passing attempts the node anyway and marks
`readiness.satisfied: false`, because the recording is evidence the action was
possible at that point. A missing state is never itself a failure. The recorded
expectation is now evaluated on a **failed** attempt as well as a succeeded one,
and a rejection is re-checked once, within the same wait ceiling, before any
failure record is built, so a page a moment late is not minted as a
non-retryable state mismatch.

Failed attempts carry a structured failure when one is known. Core owns the one
category list, `AutomationStudioAdaptiveFailureClass`, exported from
`@fluxiq/contracts` with `AUTOMATION_STUDIO_ADAPTIVE_FAILURE_CLASSES` and
re-exported by `fluxiq/automation`. A domain decides which member
applies and reports an `AutomationStudioFailureRecord` (`category`, a
producer-owned `code`, `retryable`, and optional `stage`, `expected`, `actual`,
and `evidenceDigest`) on the gateway action result, the runtime command result,
or the output dispatch result. A host may also attach one to an expectation
verdict that rejects a node's `expectedState`.
`parseAutomationStudioFailureRecord` accepts only exact, bounded,
self-consistent records and drops anything else whole.
The record travels from the dispatch result through the node result to the
attempt trace and the persisted action record, and the LLM recent-action
context carries its category but not its code or texts. Transition comparison
and adaptive failure classification read the record first; matching the
attempt's message remains only for attempts recorded without one. Core also
names the failures its own structured signals prove: a `timed_out` command is
`timeout`, a `rejected` command is `blocked_by_capability_or_policy`, a
dispatched output whose bound confirmation input never arrived is
`output_not_observed`, a succeeded attempt whose `expectedState` the host
rejected without a record that parses is `expected_state_missing`, and an
element target with no confident candidate is `target_not_found`. Output-dispatching attempts also record `targetResolution`
beside `stateRefs`: the resolution status, the candidate count, the confidence
threshold, and the best candidate's score and signals. An attempt dispatched
without runtime candidates records `unresolved_no_candidates` with a count of
zero and no threshold: Core scored nothing and enforced no floor, and resolving
the element was left to the output's adapter.

An attempt also records `clearedLayers` when a dispatch says the client closed
layers the page put over itself while the output ran (state-aware recovery,
C11). Each entry is `{ kind, control, id?, name?, controlName?, wayOut?, wayOutDefinitionId?, controlRef? }`:

| Field | What it holds |
| --- | --- |
| `kind` | A closed generic word: `overlay`, `notice`, `rate_limit`, `assistant` or `other`. The older words are still read and mapped (`consent` to `overlay`, `promotion` to `notice`, `dialog` to `other`, `engine/automation/node-execution/layer-kind.ts`). |
| `id` (t799) | An opaque id, stable for the same layer across visits: 1 to 80 characters of `[A-Za-z0-9._:-]`. |
| `control` | The dismiss control's words, whitespace-collapsed, with token-shaped runs hidden and held to 40 characters. |
| `name` (t516) | The layer's own name, as the client's page view labels the dialog. Bounded the same way, but held to 120 characters. |
| `controlName` (t516) | The pressed control's own name, bounded as `name` is. |
| `wayOut` (t470) | The domain's opaque reference to the control it pressed, kept only as a short token. The control's description stays in the domain. |
| `wayOutDefinitionId` (t516) | The node definition a step pressing that way out runs, as the domain names it. An identifier, kept with a `wayOut` token or with a `controlRef`. |
| `controlRef` (t799) | The opaque, durable target of the pressed way out: the parameters `wayOutDefinitionId`'s node runs with, as the domain resolved them (web: `{ selector, element }`); Core hands it back whole and never reads inside. A plain JSON object of at most 8 KB and 16 levels, refused whole if any key starts with `$` (a `$state` binding would read run values into the press). Kept only beside `wayOutDefinitionId`. |

Core reads the field from the top of the dispatch payload, the same place it
reads a dispatched `route` (`engine/automation/node-execution/cleared-layers.ts`):

- An entry with an unknown kind or unreadable words is dropped.
- At most twelve entries are kept from one dispatch.
- A failed dispatch carries them too.
- An attempt that closed no layer has no field.

Each attempt that closed any layer also says one step `interference` recovery
row (see the client gateway's activity contract). The dismiss words and names
stay on the trace and never reach the chat.

**Obstruction: a layer that stood in the way (t799).** A dispatch whose target
was covered, or that failed because a layer stood over the page, also reports
`outputs.result.obstruction` (one object; the latest on an attempt wins, and it
is recorded as the attempt trace's `obstruction`). A `web.action.rate_limited`
failure reports one of kind `rate_limit`. The parser
(`engine/automation/node-execution/obstruction/`) drops the whole object
when the kind is unusable or `dismiss` is not a list, and bad fields one at a
time:

| Field | What it holds |
| --- | --- |
| `kind` | The generic kind word, mapped as for a cleared layer. |
| `id`, `name`, `covers` | Opaque layer id (token), the layer's name (120 characters), and what it covers (token). |
| `retryAfterMs` | 1 to 600000, kept only on `rate_limit`, and only when the page stated it. |
| `dismiss` | At most six ways out, each `{ intent: dismiss, accept or neutral, controlRef?, definitionId?, action?: "back" }`. |

**The `clear_interference` rung presses the obstruction (t799).** For an
attempt with a pressable obstruction the rung is offered ahead of the Flow's own
interference node, whatever the failure's `retryable` (a non-retryable
`blocked_by_dialog` still gets it), and under the usual gates: the step may be
repeated, attempts remain, the rung is not spent
(`engine/automation/node-execution/obstruction/`, `engine/automation/recovery/run.ts`).
It picks the first way out whose intent is `dismiss`, else the first `neutral`,
and never `accept`; the way out needs a `definitionId` and a `controlRef`
(unless it is `action: "back"`). It runs a transient node
`{ definitionId, parameterValues: controlRef }` that declares no
consequence and is not added to the Flow, emits one `interference` recovery row
about the failed step, waits for the target's readiness and attempts the step
again. A press that fails spends the rung and the ladder goes on. A retry this
rung makes does not first show a failed card (`engine/automation/step-loop/failed-attempt.ts`).
The client's own press guard still refuses anything committing.

**A closed layer becomes a handler of the Flow (t516).** The user's rule is
that an interruption met in a run becomes a branch of the Flow: wait for it,
dismiss it, return. The client's defence closes such a layer by itself, so the
step succeeds and no failure ever reaches a repair. Some layers carry both a
`name` and a way out with its `wayOutDefinitionId`. When a step's verified
success carries one, the executor asks the run session's `learnInterruption`
callback (`engine/automation/step-loop/incident-repair.ts`).

It asks at most once per step and layer name in a run, never inside a handler
body, and never once the run is cancelled or paused.

No model is called. The session (`framework/automation-service/service/runtime-session/interruption-learning.ts`)
takes these steps:

1. It asks the domain to name the pressed way out by a handle
   (`clearedControlHandles`).
2. It proposes an `add_handler` (`interruption-handler.ts`, whose shape is the
   one `runtime/flow-authoring/bootstrap/layer-handlers/patch.ts` builds; a build gives a
   submitted Flow the same shape for a layer it cleared while exploring, t787):
   - the event is `before` that step, scoped to that step;
   - `when` is `{ fact: "obstruction", op: "visible", value: <name> }` for a
     layer that carried an `id` (a client that sends one), else the same with
     `fact: "dialog"`; `obstruction` is answered exactly as `dialog` is, and
     `dialog` stays as its alias. Handlers are keyed by `id ?? name`;
   - the one step presses the way out by `wayOutDefinitionId` and the handle,
     and declares no lasting consequence;
   - `completionCheck` is the same fact `absent`;
   - `then` is `resume`.
3. The domain resolves the step's handle from the Flow's view history, as a
   build's step is resolved. A domain may reconstruct that view directly from
   the recorded dismissal, so playback needs no preceding exploration look.
4. The handler then takes the in-run repair's own path: preflight, overlay,
   review record, adaptation and promotion gate.

The handler writes no wait (supervisor, 2026-10-13). It fires when the dialog
is visible as the step starts. The defence remains the backup for a layer that
opens later.

The executor holds the overlay for the rest of the frame and stamps the step's
attempt with the repair. The run lists the repair in `trace.repairs`, so the
run's judged end settles it as it settles any held fix: applied to the saved
Flow when the run is judged to answer.

The run detail carries two interventions, a `diagnosis` and a `runtime_patch`.
Both have `validation.ok: true`, are marked `deterministic`, and name no
provider. It also carries the patch attempt (`preflightOk: true`) and the
adaptation id. The validation marks mean the dismissal resolved and the
handler passed structural preflight; they do not claim the new handler body
has executed. Its held adaptation still awaits the judged whole run.
Several layers closed by one attempt have distinct repair, adaptation and
proposal identities, even when learned in the same millisecond. A failed,
refuted or unjudged run leaves each adaptation unapplied and reviewable.

A run that keeps adaptations gets the callback whether or not its context
invokes a model. A dry run gets none, and so does a lane that only diagnoses or
proposes.

The trace a run persists withholds every value that run resolved out of a
parameter state binding, and every input the run was given. `runAutomationStudioGraph`
is the one place a run trace is produced, and it rewrites the finished trace on
the way out:
- **A resolved value** is kept only when it is identical to the one the Flow
  document carries at the same position. Anything resolution supplied is
  replaced in place by `AUTOMATION_STUDIO_WITHHELD_VALUE` (`[withheld]`): in
  effect payloads, outputs, inputs, run values, and state diffs, and inside the
  prose of messages and failure records.
- **A run input** is withheld by position -- in the trace's `values` and in each
  attempt's `inputs`, wherever the entry still holds the value the caller
  supplied, whether or not a node reads it -- and by value: each of its texts and
  numbers is recorded for the same rewrite as a resolved value
  (`engine/automation/trace/withholding.ts`, `supply`), so a copy a node makes under another key
  is withheld too, and every dispatch is told to withhold it in its command
  attempt. The cost is that a value the run computed that equals a supplied
  input also reads `[withheld]` in the saved trace; the executed trace keeps it.
  An input still equal to the default the Flow's published interface declares
  is authored, not supplied (`declaredInputDefaults`, which
  `composite-executor.ts` sets for a Call Flow child), so it is withheld only by
  position.
- **A Call Flow child's withheld values** are withheld from its parent's saved
  trace as well, and the attempt keeps the child's saved trace.

A run's supplied inputs are withheld at rest outside the trace too: the runtime
session record's `metadata.inputs` and the run-summary envelope keep each key
and read `[withheld]`. Ids, statuses, routes, and timestamps are never
rewritten.

Execution reads real values; only the saved copies are withheld. The run executes
with the real value, a Call Flow parent builds its outputs from the trace its
child executed, and a live-patch rerun is seeded from the failed attempt as the
run executed it. So the trace still explains a failure without carrying the
credential that caused it. The rules and the reasoning are in
[Automation Studio native and importer nodes](automation-studio-native-nodes.md#a-resolved-value-never-reaches-the-persisted-trace).

The saved trace also keeps each value once. An attempt's `inputs` are every value
the run held when its node executed, every earlier step's outputs and page
snapshots included, so copying them onto each attempt made a persisted trace grow
with the square of its steps (lane A round 8: 15.2 MB for 19 attempts). Before rows
become markers and values are withheld, `automationStudioTraceWithSharedInputs`
(`engine/automation/node-execution/shared-inputs.ts`) rewrites every attempt after the first
to hold in `inputs` only what changed since the attempt before it, and records in
`inputsSince` that attempt, each changed value an earlier attempt keeps in its
`outputs` (by attempt id and output key), and the keys that were dropped. A value
is named only when it is that very object (or the same text of 128 characters or
more), and a run input at its own key stays in place for positional withholding, so
the rewrite is exact. A reader of a saved trace reads an attempt's whole inputs
with `automationStudioAttemptInputs(attempts, index)` against the whole attempt
list; the executed trace, which live-patch and a Call Flow parent read, keeps
whole `inputs`. Traces saved before this hold whole `inputs` and no `inputsSince`,
and read back unchanged. The shared form never leaves Core: every endpoint that answers
with a saved trace -- `get-runtime-session`,
`get-flow-run-detail` (a repair's
`completedTrace`) and `export-flow-run-audit` -- hands its answer through
`automationStudioWithWholeAttemptInputs` (`engine/automation/node-execution/whole-inputs.ts`), so a
client reads each attempt's whole `inputs` and no `inputsSince`.

`list-runtime-sessions` answers no trace (t604): one page of bounded summaries (ids, status, times, the
small fields a list needs), filtered by Flow, run, build or `statuses`, newest queued first, with a `limit` and a
cursor to the next page; a full session is read by id with `get-runtime-session`. A body the route cannot serialise
answers a coded JSON 500 and the server keeps serving. The extension's Stop asks only for runs that are not over.

Whether an expected state actually holds is the host's decision, not Core's. A
host runtime boundary may bind `expectationEvaluator(conditions, mode,
timeoutMs, context)` beside `captureStateSnapshot`, `inspectStateDiff`, and
`rollbackHint` (and `runEnded`, the one notice that a run is over; see "The run a host
is asked about" in `runtime-ownership.md`), and `bindHostRuntime` carries it into every graph run. The
`builtin.policy.expectation` node awaits it and routes `failed` with an
`expected_state_missing` failure when the host rejects. For any other node
whose attempt succeeded and that carries an `expectedState` with at least one
key, the transition comparison asks the host after the action (an empty
`expectedState` names nothing to check and counts as none), naming the snapshot the attempt
ended on, and reports the conditions the host checked instead of counting
expected-state keys. A rejection there fails the attempt: its status and route
become `failed`, its message is the host's, and its `failure` is the host's
record when that record parses, otherwise Core's `expected_state_missing`
record with code `core.policy.expectation_rejected`. The comparison keeps the
host's verdict against the action's own outcome. The run then routes the
attempt as it routes any failed attempt, so the next node is not dispatched
unless a failed-route edge or the recovery ladder leads there. Failed, waiting,
and cancelled attempts are not asked, an evaluator that throws leaves the
attempt as it was, and a host that binds no evaluator is unchanged: the
expectation passes unconditionally and expected state is read from the
attempt's own route as before. A recording mapper can propose that
`expectedState` for a recorded action;
[Recording-derived nodes](automation-studio-native-nodes.md#recording-derived-nodes)
describes how it reaches the node.

Subflows are persisted as Flow-owned behavior units with route tags,
input/output mapping, graph reference, local instruction IDs, proposal-mode
override. (A `stability` block once sat here; nothing ever updated it, and it is retired. How far a saved part has been proven is derived from its runs, in the project library: `runtime/project-parts/trust`.) New subflows receive an isolated graph Flow by
default so editing a subflow does not mutate the parent Flow/router graph. The
Subflows workspace is only a paginated directory; selecting a row resolves the
subflow's graphFlowId and opens that graph in the normal Flow editor. Backing
subflow graph Flows are not shown as separate top-level Flows.

Router and Subflow saves require an existing top-level owner. Subflow graph IDs
are Core-generated, must resolve to a graph with matching ownership, and cannot
be reassigned. Public graph deletion rejects owned Subflow graphs; the owning
Subflow deletion path performs the guarded cascade. Routed adaptive retries
revalidate the exact parent/Subflow pair and preserve Router decisions and
Subflow-entry evidence in run detail. A routed retry reruns the selected
Subflow's graph from that graph's start;
[What the shipped app reaches](#what-the-shipped-app-reaches) says when the
shipped app retries at all.

Legacy Subflow documents that predate `graphFlowId` remain compatible. SQL
projection derives the deterministic backing Flow ID and, when no graph exists,
synthesizes an empty isolated graph from the parent Flow before writing the
Subflow row. Referenced Subflows and their graph Flows are projected before the
Router that targets them. This lazy repair is a SQL/graph compatibility action,
not a canonical JSON backfill: the legacy Subflow document receives
`graphFlowId` only when it later goes through the normal Subflow save path.

Structural adaptation patches that create or edit subflows, routers, or
recovery paths must be linked to an adaptation review record before they can be
saved. This keeps recovery/adaptation behavior auditable through the same
Adaptations surface used for generated Flow edits.

The LLM harness is a constrained runtime boundary, not an agent with direct
write authority. Core builds a provider-neutral task request from compact run
context, resolved instructions, policy gates, subflow inventory, action
history, and route/state evidence. A host supplies an
`AutomationStudioLlmProvider` callback and provider/model metadata; Core does
not embed provider credentials or domain prompts. Prompt versions are stable
IDs per task family, including runtime diagnosis, runtime patch, router patch,
subflow patch, expectation/action-target patch, instruction suggestion, change
proposal generation, and diagnosis-only reporting.

For instruction-first jobs that require evidence gathering before generation,
Core also exposes a provider-neutral bounded evidence-loop coordinator. A domain
registers a small allowlist of tool descriptors and supplies the tool executor;
Core validates each model decision, rejects unknown or repeated calls, caps
iterations, tool calls, and accumulated evidence bytes, propagates cancellation,
and returns content-free trace/accounting metadata with the final candidate.
Domain adapters own their tools and evidence projection (for example, browser
navigation and DOM inspection remain outside Core). Provider execution still
runs on the caller's own key under the per-run budget, and the final
candidate must pass its existing typed validator and review lifecycle before it
can become durable behavior.

Harness outputs are strict structured records. Diagnosis, runtime patch,
change proposal, and instruction suggestion responses are validated before they
become intervention evidence. Runtime patches are temporary run-context
instructions only, while durable router/subflow/expectation/action-target edits
must become proposal/adaptation records and pass the existing validation gates.
Outputs that contain executable code, scripts, function bodies, unsupported
patch kinds, missing targets, or unsafe broad rewrites are rejected as
diagnostics rather than applied.

Live patch testing executes temporary fixes against a cloned Flow and current
run context. It supports bounded action sequences, wait/retry adjustments,
target overrides, recovery subflow calls, and temporary reroutes. Preflight
checks adaptation policy and side-effect approval before execution, and a
target override also needs the domain check to accept it. A
successful patch can mark the original action retryable and produce a candidate
adaptation; structural fixes are reviewed through the same adaptation surface
according to approval mode. Failed patches remain run evidence and rejected
adaptation candidates. The clone starts at the failed node, or at the node a
reroute or node-targeted patch names. The shipped app gives live patch testing
no provider; see [What the shipped app reaches](#what-the-shipped-app-reaches).

Adaptations are reviewable change evidence. The Adaptations workspace groups
them by status, shows trigger/diagnosis/failed action/patch/validation/risk
detail, and routes review actions through privileged service mutations.

Applying a runtime adaptation first passes its promotion gates,
`evaluateFlowAdaptationPromotionGates` in `runtime/adaptation/recovery/adaptation-promotion.ts`.
They ask for evidence, not for the absence of an objection:

- **A succeeded trial or replay, or a named reviewer's approval.** The gates
  read the confidence tier the saved validation results earn
  (`decideAutomationStudioChangeConfidence` in `runtime/adaptation/flow-change/`). A result
  with no kind counts as a trial, and a result of any other kind counts for
  nothing. A `validated` status is a claim, not evidence. The reviewer is read
  from `metadata.review.approvedBy` and is never `runtime`. An approval never
  outweighs a failure: while the latest counted trial or replay is a failure,
  the adaptation is refused.
- **Not destructive, disabled, or rejected.**
- **A linked change proposal** for a structural adaptation.
- **A target** on every patch except `create_subflow`.

Review tries the typed project store first, then the Flow Bootstrap lifecycle,
then the file-backed applier, and the two runtime-adaptation paths both run the
gates. The typed store, `AutomationStudioProjectAdaptationStore.applyApprovedAdaptation`,
takes them as a required `promotionGates` argument, because importing them
would close a module cycle. Missing gates, gates that throw, or anything but a
consistent verdict refuse the apply and record a `policy_blocked` audit event.
For an approval that predates `metadata.review.approvedBy`, the store hands the
gates the latest named `approved` audit event instead.

Applying an adaptation records a reversible application record instead of
silently editing Flow JSON; structural changes continue through adaptation
review. In the typed store an apply is one graph patch. It writes each changed
node's whole parameter map, so the stored inverse restores it exactly, and
stamps the node with the adaptation ID. An action-target repair is written
where the node reads its target when it runs. For a native node that is
`parameterValues.target`. A recorded step is a `builtin.policy.action` node,
which dispatches only its `parameters` payload, so its repair is written to
`parameterValues.parameters.target`. A recorded step whose payload is not a
plain object is refused rather than recorded as applied, and so is any
`edit_recovery` patch, which has no durable form. Inserted steps are kept as
`insert_steps`, written by the same overlay their trial ran. In the shipped app, automatic
promotion never applies an adaptation; see
[What the shipped app reaches](#what-the-shipped-app-reaches).

An apply is durably saved, or it fails and says why. Both paths stamp the node
a patch writes and record the revision the apply produced:

- **The typed store's graph patch.** After the patch commits, review writes the
  canonical graph through to the Flow document
  (`synchronizeCanonicalFlowGraphProjection`). If that write fails, the store
  rolls the graph patch back and records an `apply_failed` audit event
  (`withdrawUnwrittenApply`). The adaptation is left `reverted`, and the apply
  throws "was not applied: the updated Flow could not be written (...)". A
  runtime promotion records that as `notAppliedReason: "apply_failed"`. If the
  rollback fails too, the error says the graph holds a change the document does
  not. The applied revision is the patch's new graph revision.
- **The file-backed applier.** It writes a node patch with
  `framework/automation-service/service/adaptations/graph-flow-patch.ts`, which stamps the node's
  `metadata.adaptationIds` as the typed store does. Every Flow it saves (the
  target graph, the Flow's own or a Subflow's, and the parent Flow that lists
  `appliedAdaptationIds`) goes through `saveFlowOrRestore`. A save that fails
  part-way, with its cached copy written and its document not, is undone from
  the Flow as it was before the change, and only then does the failure
  propagate. A failed apply therefore leaves neither a half-written graph nor a
  parent that claims the change. The stored `appliedRevision` is the newest
  revision in the target graph's chain once the applying save has run. A graph
  with no revision chain has no revision to name, so none is recorded. Recording
  the base revision would read as "applied, nothing changed" (t508).

### Repairing a true failure in the run

A model repairs a Flow in the run, at the step that failed, and the run carries
on (state-aware recovery plan, C6 step 8 and C12; user, 2026-10-09: "call model
to analyze situation and fix the flow at the step it fails at rather than
having to do it detached from the live runtime"). It is reached only on a
**true failure**: retries spent and no On Fail path, handler, state route or
alternative moved the run on. A retry, a planned fail (an On Fail path that took
the run elsewhere, an authored stop), a skipped optional step and a state route
never reach it, and an uncertain lasting act stops as Outcome uncertain
instead.

**The executor holds the run.** On a true failure the step loop does not return
(`engine/automation/step-loop/incident-repair.ts`): frames, values, loop
positions, pace and the defence ledger stay as they are, the chat shows "Fixing
a step", and the executor asks `options.repairIncident` once for the incident,
with the incident, its smallest unit (the failing node, the handler that
failed, or the called part whose contract broke), the graph of that unit's
frame, the failed attempt and every attempt so far
(`engine/automation/lifecycle-run/`). An overlay it gets back
replaces that frame's graph, or the called part's graph, for the rest of the
run, and the failing node is attempted again from where the run stood, at the
same loop pass and row, with a fresh retry floor. That attempt is the fix's
trial: if the node's expected state, the handler's completion check or the
part's success check holds, the run simply goes on; if not, the overlay is
dropped and the run ends failed with its incident record.

**The run session supplies the callback**
(`framework/automation-service/service/runtime-session/in/run-repair.ts`), bound in
`runRuntimeSession` once the run's adaptation context is resolved. It is
supplied only to a run whose context invokes the model and creates adaptations,
and not to a dry run or to the `diagnosis_only` and `diagnose_and_adapt`
lanes, whose fix must never run; any other run has no callback, and a true
failure ends it as before. For each incident the callback:

1. **Runs the one recovery pipeline, held in place.** It calls the after-run
   pipeline (`runtime/adaptation/recovery/annotation/annotate.ts`) on the run so far,
   with `inRun` (`runtime/adaptation/recovery/annotation/in-run.ts`). The pipeline is
   today's, with all its gates: the invocation gate, the training-mode and
   budget refusals, provider resolution, the standing authority, the
   failure-evidence capture, the diagnosis at `gather`, the deterministic
   plan, exploration, and the patch at `implement`. `inRun` changes three
   things. Its `slot` is the typed `inRunRepair` packet slot, on the
   `runtime_patch` request only (`runtime/adaptation/recovery/in-run-repair/slot.ts`):
   the unit and its contract (a node's definition, screened parameters and
   routes; a handler's registration and body; a part's interface, success
   check, entries and checkpoints,
   `runtime/adaptation/recovery/in-run-repair/unit-contract.ts`), the incident, the
   recoveries already tried and the acts already completed (`history.ts`), as
   ids, codes and authored data only, never a run value. The plan built for
   it, and its re-plan after exploration, offer `add_handler` and
   `replace_unit` beside the two ordinary kinds that change only the failing
   node (a target override and a wait-retry); a reroute, a step insert or a
   recovery-Subflow call leaves the unit, so it is never offered in the run
   (`runtime/adaptation/recovery/plan.ts`). Its `apply` overlays the patches on
   the held run in place of the detached trial on a cloned Flow. Its `purse`
   is the run's one purse (below).
2. **Asks the person in the run's thread.** An exploration step, or a fix,
   that needs a permission the run does not hold asks for it in the run's own
   thread while the run is held, as the after-run recovery does; a refusal is
   `none`, recorded as a not-run attempt with its code.
3. **Stays under one purse per run.** Every incident of the run draws on one
   purse, `{ budget, ledger }`: the run's cost ceiling, lowered by the Flow's
   limit and the resolver's, as the detached recovery's is. The diagnosis,
   exploration and patch calls of every incident count against it. Once it is
   spent the pipeline refuses before its call (`llm_budget.run_cost_limit`)
   and the callback answers `none`.
4. **Checks and overlays the fix.** Each patch must be a kind the plan allows,
   and must change the incident's unit and nothing else (C12): the failing
   node's own target override, wait-retry or `replace_unit`, an `add_handler`
   scoped to that node or its part, or, for a handler or part unit, a change
   to that unit; a handler scoped to more nodes widens its scope, which is a
   separate repair (`framework/automation-service/service/runtime-session/in/run-repair-unit.ts`,
   checked on the patch and again on the overlay's changed unit, before any
   trial). A fix that would lastingly
   act asks the run's permission gate, and one that does not say what it would
   do is refused; a target override is judged against the failure evidence
   and the explored evidence the patch request carried
   (`runtime/adaptation/recovery/annotation/target-evidence-check.ts`); then the
   detached path's preflight, and `overlayAutomationStudioRuntimePatch`, whose
   unit digest guard refuses a change to any other unit. A refusal anywhere is
   `none`, with its reason.
5. **Records it, unsaved.** Each fix is saved as a pending adaptation of this
   run (`prepareAutomationStudioInRunRepair`, `runtime/adaptation/live-patch.ts`): it is
   `testing`, its verification is `unverifiable` with reason `in_run_trial`
   and `awaitsJudgedRun`, a structural fix links its change proposal (the
   review record), and the promotion gate holds any unattended apply for the
   run's judged end. The run detail carries one receipt per fix and per
   incident that got none as `metadata.inRunRepairs` (`repairId`,
   `incidentId`, `outcome` `overlaid` or `none` with its `code`, the
   adaptation, its `approvalDecision`, and what the purse has spent). What
   each in-run recovery recorded joins the run detail as an after-run
   recovery's would (`framework/automation-service/service/runtime-adaptation/context.ts`): its
   interventions, so their usage rolls into the run's summary; its adaptation
   and proposal ids; the latest `llmGate`, `recoveryTrace` and
   `permissionRequest`; and its `runtimePatchAttempts`.

**A deliberate stop never calls the model.** A failed attempt of an End whose
`resultStatus` is `failed` ends the run with the End's authored message before
the effect check, the ladder, On Retry, On Fail, any incident or the callback
(`engine/automation/step-loop/failed-attempt.ts`). The recovery after the run
refuses it too, as `llmGate.code: "llm.gate.deliberate_stop"`, and asks no
model (`runtime/adaptation/recovery/annotation/early-refusal.ts`).

**A held fix is validated, and saved only after a judged whole run.** The run
is the fix's pass: it began at the Flow's start and ran the fix where it
failed. The fix's trial is the executor's re-attempt of the unit, the in-run
equivalent of a passed live trial. When the run has ended, a fix the run kept
(the root trace's `repairs`) whose re-attempt succeeded on positive evidence
moves from `testing` to `validated`, with the re-attempt recorded as its
succeeded `trial` (basis `in_run_trial`,
`framework/automation-service/service/runtime-adaptation/held-fix-validation.ts`), whether or not
the run may promote. Positive evidence is a declared expected state the host
judged and found holding (the comparison's `metadata.hostEvaluated`, set only
where the host's evaluator answered, so an evaluator that threw proves
nothing), or, where no expected state is declared, every declared output
observed. A match read off the route, or off the effects alone, and a step
that declares nothing, prove nothing on their own: the fix stays `testing`, as
a detached target override with no evidence does, and the run still carries on
with it held. A dropped fix stays `testing`. The judged verification of a
repaired run reads the Flow the run ran, with its kept fixes overlaid
(`framework/automation-service/service/runtime-session/held-repair-verification.ts`), and a kept
fix counts as a durable change in the run's metrics once the judged end keeps
it. Validated is not saved:
the judged-promotion gate below settles each in-run adaptation like any
pending patch, reading which fixes the run kept from `repairs`
(`automationStudioRunInRunRepairAdaptationIds`): a dropped fix did not run and
stays unapplied as `not_rerun`. A kept fix is applied only when the run ended
`succeeded` and its result was judged to answer, and the judged run is
recorded as its evidence. A run whose fix held is judged as a repaired run,
under the result check's `after_repair` rule, as the detached resume is.

**The detached path is for a run that could not hold.** The recovery that runs
after the run (`runtime/adaptation/recovery/annotation/annotate.ts`) and the resume it can
lead to (`framework/automation-service/service/adaptations/adaptive-retry.ts`) stay for a run whose
session supplied no callback or whose executor never asked it
(`engine/automation/step-loop/incident-repair.ts`): a failure inside a
handler's body, a failure of a permission category, a run held by a pause, or
one with an uncertain act behind it. An incident
the run already asked about in place, fixed or not, is never sent to a model
again: the detail already carries that recovery's record, and otherwise the
recovery records `llmGate.code: "llm.gate.repaired_in_run"`; either way it asks
nothing. A held recovery that threw (a read it deliberately does not catch,
such as the run's thread) is thrown again by the step after the run, which
ends the run on it. A refuted result is a different question and is not held
to this.

**The durable form.** `add_handler` and `replace_unit` are change kinds of their
own (`flows/authoring/model/flow-adaptation.ts`), structural and gated like every recovery path
(`framework/automation-service/service/adaptations/gates.ts`). The graph transaction does not claim
them; the file-backed applier writes them through the unit repair applier
(`framework/automation-service/service/adaptations/unit-repair-apply.ts`), with the same overlay the
run used (`unit-repair-change.ts`), so the saved graph gets exactly what the
judged run ran:

- a node or handler fix goes to the Subflow graph the adaptation names, a part
  fix to the part's own graph, and a handler of automation scope to the
  automation's `recovery` Subflow graph (C4), created on demand and deleted
  again by a rollback;
- a replaced unit records the digest it had when the repair was made
  (`before.unitDigest`), and the apply is refused when the saved unit no longer
  has it;
- an adaptation carrying a unit repair carries nothing else, a `replace_unit`
  whose target and unit disagree is refused, and the overlay refuses any change
  to a second unit;
- the written graph is validated with its Subflow's role before it is saved.

### Applying a runtime patch waits for a judged whole run

A runtime patch reaches the stored Flow only after a whole run that ran it, from
the Flow's start, was judged to answer the request (user, 2026-10-02: the loop
"must test the entire flow & have that judged success at least one time"). An
in-run repair is settled by the same rule (step 5), its run being its pass. The
order below is the detached path's, as built:

1. **The run fails at a step.** It began at the Flow's start; a run never takes
   a `startNodeId` from `runRuntimeSession`.
2. **The patch ladder writes a patch and trials it** from the changed node on a
   throwaway copy (`runtime/adaptation/live-patch.ts`), and saves the adaptation.
   A trial that failed leaves the patch discarded. One that passed with nothing
   declared to prove it (`no_evidence`) waits on the judged run
   (`awaitsJudgedRun`): a target override, or inserted steps that declared no
   consequence and did nothing lasting in their trial. So does one verified only by
   rows nobody said how many of were owed (`records_minimum_undeclared`), as a
   read's own target override is. The trial goes on past the change and a resume
   goes over that ground again, so a trial that did something lasting past the
   change, under any patch, is not carried on from (`actedLastingly`).
3. **The promotion gate decides, and nothing is applied.**
   `promoteAutomationStudioRuntimeAdaptation`
   (`framework/automation-service/service/runtime-adaptation/runtime-promotion.ts`) records the
   decision. One that allows an unattended apply says `autoApply: true`,
   `applyAt: "judged_whole_run"` and `applied: false`; one that sends the change
   to a person is recorded as before.
4. **The run resumes on the unapplied candidate.** The resume
   (`framework/automation-service/service/runtime-adaptation/repair-rerun.ts`) reads the stored Flow
   and writes every pending patch of this run onto it in memory, by the same
   function an apply uses (`framework/automation-service/service/adaptations/graph-flow-patch.ts`).
   It keeps the run's id, so the run that is judged went from the Flow's start,
   through the patched step, to its end. The pass records the patches it ran as
   `adaptiveRetry.candidateAdaptationIds`. A pending patch that cannot be read,
   or cannot be written onto the Flow, declines the resume
   (`repair_rerun.candidate_unreadable`, `repair_rerun.candidate_unwritable`)
   rather than running a Flow the patch took no part in.
   - **A trial that ran the Flow to its end** leaves nothing to resume
     (`resume_point_completed`), and it is already the whole run: it began at
     the Flow's start and finished on the candidate. Its saved trace rides on
     the patch's receipt (`completedTrace`, `runtime/adaptation/recovery/annotation/patches.ts`)
     and is adopted as the resumed pass -- appended to the run's own trace,
     `adaptiveRetry.trialCompleted: true` -- with nothing run again. The trial
     numbers its attempts after the run's, so the two never share an id.
   - **A patch the refuted result's repair wrote** has no failed step to resume
     from. The run is run again from the Flow's start on the candidate
     (`repairedRerun.candidateAdaptationIds`), the same whole-Flow re-run a
     re-authored Flow takes (`automationStudioRefutedResultRerunsFlow`,
     `runtime/adaptation/recovery/refuted-result/reauthor.ts`), and that run is judged.
     Before it starts, a patch an earlier pass already ran is settled on that
     pass's ending, so a later verdict never stands for it.
   - **Any re-run from the start, a re-authored Flow's included,** goes through
     every step again, and the completed-act ledger does not outlive a pass. So
     where a step that states a lasting consequence ran, or an outcome stayed
     uncertain, the re-run is declined (`repair_rerun.lasting_act_may_have_landed`)
     and the act is not repeated. The run stays failed on the answer that was
     judged, says the fix wasn't run and why, and the edit is settled unapplied:
     a held re-author is rejected (`not_rerun`), so it stands in the way of no later
     build, and the stored Flow is unchanged. A press with no statement is not
     caught: its verb says only that the page decides what it does. No path runs a
     re-authored Flow from just after the last lasting act: a resume needs a trial's
     resume point in the graph that ran, which a re-authored graph does not have.
   - **The same check runs before anything is paid for**
     (`automationStudioRerunPreflight`). Both re-author routes ask it before their
     build, and a refuted run asks it before the ladder too, since a patch on one can
     only be kept by that same re-run. Where the re-run would be declined, no model is
     asked, no edit is built, and the run records the declined re-run and says the
     same. The re-run keeps its own check. Each pass's own steps are read against the
     graph that pass ran and left as its word on the session
     (`repairRerunPasses`), and a trial's lasting act on its receipt, since a later
     read may not be able to get that graph back and a trial is on no pass's trace.
5. **The result is judged, then the patch is settled.** Once
   `verifyAutomationStudioRuntimeSessionResult` returns, the service settles every
   pending patch of the run (`settleAutomationStudioRunJudgedPromotions`,
   `framework/automation-service/service/runtime-adaptation/judged-promotion.ts`). It is applied,
   through `review-flow-adaptation`'s apply and so through the promotion gates,
   only when the run ended `succeeded`, its verdict was performed and is
   `answers`, and a pass ran the patch. Otherwise it stays unapplied with
   `notAppliedReason`: `not_rerun` (no pass ran it -- the resume was declined,
   or the Flow was re-authored before it ran), `run_cancelled`, `run_failed`,
   `refuted` (judged, and not `answers`), `not_judged`, `run_parked` (the run
   stopped waiting on a person), `run_errored` (the run threw; settled by
   `endAutomationStudioRuntimeSessionAfterThrow`'s `settleAfterThrow` port after
   the session is marked failed), or `apply_failed` (judged to answer; the
   apply refused). The decision on the adaptation and on the run's
   `runtimePatchAttempts` (or `inRunRepairs`) receipt carry `judgedRunId` and
   `settledAt`. A
   settle is final: no Core path continues a parked run, and a continuation
   would run the stored Flow rather than the candidate, so it could not be the
   judged whole run for the patch.

**Why the trialling run is the judged whole run.** The trial and the resume
continue one run that began at the Flow's start: the steps before the patched
one are the same in the candidate and the stored Flow, and the steps after it
ran on the candidate. Running the Flow again from its start after an apply would
repeat every lasting effect the run already had, which is why the resume exists
at all, and why a trial that already ran to the end is adopted rather than run
again. A re-run from the start happens only where there is no step to resume
from: after a re-authoring, which settles every pending patch first (it was
written for the graph before), or for a patch the refuted result's repair
wrote, which that re-run carries as its candidate.

**Reuse.** Only an applied patch changes the stored Flow, so only it is run by
later runs, replayed as evidence by a run that asks no model, and counted as
changed durable behavior (`automationStudioDecisionAppliedAutomatically`,
`runtime/adaptation/durable-behavior/`: `autoApply: true` and `applied` not `false`; a
decision recorded before this rule carries no `applied` and was applied when it
was made). An unapplied patch keeps its trial evidence and its `validated`
status, and a person can still apply it through review.

The run panel uses the server's `summary.durableBehaviorChanged` when reading a
run back after a timeout or reconnect. It does not derive learning from created
adaptation IDs or automatic-approval intent. A missing summary flag stays
unknown; an explicitly false flag explains that no change was kept. A true
flag says that this run kept a change for future runs, covering runtime patches,
in-run handlers and kept reauthoring, without claiming a later run reused it.
The adaptation's own details remain the authority for proposed, waiting,
held-back and applied decisions. Chat completion, web detail metrics/headlines
and extension rows use this same historical flag; a later current applied
status cannot override false or unknown. Chat names a kept change kind only
when its automatic applied decision belongs to the same run. Positive exact
counts and kinds are omitted where that attribution is unavailable. Proposed,
validated, rejected and unreadable current statuses remain distinct from
whether the completed run kept a change.

Build and re-author repairs are gated separately, by a whole-Flow run judged on
the Flow as it finally stands (t244).

Training modes make adaptation temporary and explainable. Normal mode keeps
LLM intervention and adaptation creation off by default. Train-for-N-runs and
train-until-stable enable adaptive behavior only inside an explicit window,
while continuous adaptive mode keeps learning open. Stability metrics combine
deterministic successful runs, LLM interventions per run, unresolved failures,
repeated triggers, accepted/rejected adaptations, and time since structural
change. Budgets cap interventions, tokens, and cost, and frozen Flow/route/
subflow scopes can collect evidence without auto-applying structural changes.
In the shipped app, no training window reaches a provider; see
[What the shipped app reaches](#what-the-shipped-app-reaches).

### What the shipped app reaches

The service can run every path above for a host whose provider resolver returns
a provider. The shipped app's framework host builds its programs with
`createGlobalProgramRuntime`, which binds the session-key resolver: it returns a
provider only for a request that names a caller, and pays with that caller's own
authorized key. A build's caller is the signed-in actor who asked for it; a run's
is the actor of a `run-runtime-session` request that names a `runIntent` (that endpoint was removed in t1114: a run is a FluxNode run, whose caller is its FluxNode caller). The
intent selects the lane and is audit metadata; it does not authorize or filter
task kinds. Each path reaches a model as follows:

- **Flow bootstrap generation:** `generate-flow-bootstrap-adaptation`, whose
  caller is the request's actor.
- **Runtime diagnosis:** a run with a `diagnosis_only`, `diagnose_and_adapt`, or
  `explore_and_adapt` intent. A run without an intent has no caller and gets no
  provider in any training mode. When a training window lets such a run ask,
  the harness records `llm.provider_missing` and calls no model.
- **Evidence gathering during a recovery:** a `diagnose_and_adapt` or
  `explore_and_adapt` run. Each `evidence_tool_decision` call chooses one of
  the domain's registered evidence tools. The captured failure evidence goes to
  the diagnosis and the patch only, never to these calls.
- **Runtime patch requests:** a `diagnose_and_adapt` or `explore_and_adapt`
  run. The `diagnose_and_adapt` lane saves its one target override as a
  high-risk proposal and never executes it, and gets no in-run repair. The
  `explore_and_adapt` lane asks once per true failure at the failing step and
  overlays the fix on the held run
  ([Repairing a true failure in the run](#repairing-a-true-failure-in-the-run));
  a run that could not hold sends each patch to live patch testing. A `diagnosis_only` run sends no patch
  request, because its lane turns adaptation creation off.
- **Live patch testing:** an `explore_and_adapt` run, which Runtime Debug does
  not offer and an API caller must request. Its patches run against a cloned Flow
  with the run's own execution options, for at most 50 steps, only when the
  Flow's adaptation policy allows runtime recovery and that patch kind. A
  side-effecting patch runs only where the consequence permission gate permits
  it (see [What a recovery may do that outlasts it](#what-a-recovery-may-do-that-outlasts-it)).
  The `diagnose_and_adapt` lane never executes its patch, a `diagnosis_only` run
  sends no patch request, and a run without an intent has no provider.
- **Result verification:** a run's own caller. A run nobody is watching has no
  model to judge it with ([the standing authorization](#the-standing-authorization-for-runs-nobody-is-watching) went, t1114 B16).
- **Automatic promotion:** no intent. Core decides it for each adaptation a
  runtime patch saves, which in the shipped app comes only from an adapting
  run, and applies an allowed one only after the run's judged end (see
  [Applying a runtime patch waits for a judged whole run](#applying-a-runtime-patch-waits-for-a-judged-whole-run)). Every explicit run is forced into manual proposal mode, and the
  promotion gate sends manual-mode adaptations to review; a `diagnose_and_adapt`
  proposal is high-risk as well. An adaptation is applied only through the
  review endpoint, `review-flow-adaptation`, which needs `flows.write` and a
  pass from the promotion gates, not a PIN.
- **The retry after a patch allowed unattended:** no intent. The retry runs only
  when the gate allowed a runtime patch to be applied automatically and the patch
  marked the original action retryable, which the shipped app never produces — and then only when that
  patch’s trial also vouched for continuing, after which it resumes at the
  trial’s resume point instead of the Flow’s start, on the unapplied candidate. A run with an explicit
  intent skips the retry at both of its call sites in `runRuntimeSession`.
- **Training modes:** every canonical run in a project still computes its
  training-mode behavior, records it in run detail, and takes its recovery
  budget from the Flow's settings and policy. The LLM intervention, adaptation
  creation, and promotion a training window turns on still need a provider,
  which a run without an intent does not get. A run with an explicit intent
  replaces the window's behavior with its lane's. `diagnosis_only` turns
  recovery, adaptation creation, and promotion off. `diagnose_and_adapt` turns
  recovery off and allows only its one manual-review proposal.
  `explore_and_adapt` also turns recovery off and allows manual-review
  proposals within the Flow's policy. An exhausted training budget stops none
  of the explicit lanes; each spends the run's own budget instead of the
  training settings'.

In a host whose resolver lets a run reach the retry, the retry runs the candidate
-- the stored Flow, or a routed run's selected Subflow graph, with the run's
pending patches written onto it unsaved -- in the same run session, from the
trial's resume point (below).

### What a trial proved, and whether the run may continue

A trial of one change answers two questions, and Core keeps them apart because
the cost of confusing them is not symmetric. `decideAutomationStudioChangeVerdict`
(`runtime/adaptation/flow-change/verdict.ts`) answers **was the change proved?** over the
attempts the trial made, per changed node and from observed evidence only.
`decideAutomationStudioChangeResume` (`runtime/adaptation/flow-change/resume.ts`) answers
**may normal deterministic execution continue, and from where?** It reads the
same checks and never the proof outcome, so neither answer can stand in for the
other.

A verdict therefore carries three things beside its outcome. `checks` is what
was looked at and how each came back. `resumeFrom` is where the run reached —
the node the last changed node’s route led to and that route, or a finished
run, naming the Subflow whose graph holds that node id when the trial ran inside
one. It is present whatever the outcome, because where a run got to is a fact
the trial observed: a change that proved nothing, or that was contradicted,
still left the run somewhere and the loop still needs to know where. `resumable`
is the permission, and it is false unless all of the following hold:

- There is a resume point.
- No check failed.
- No check is `unknown`. A check exists because something declared it, so
  "could not tell" is not "held", and that outranks other evidence that did
  pass: a change proved by a later assertion whose own node’s declared state
  the host could not evaluate is verified and **not** resumable.
- At least one evidence check passed. An action that ran without failing has
  shown nothing, so success alone never makes a run resumable.

`notResumableCode` names which of those refused: `no_checks`, `check_failed`,
`check_unknown`, `records_minimum_undeclared`, `no_resume_point` or `no_evidence`.

Every node gets a first attempt and up to three automatic retries, and each
retry is an attempt of its own, linked to the failed attempt it replaced by
`retry.previousAttemptId`. The verdict judges a node by the attempt that
stood. A replaced attempt is marked `retried`
(`automationStudioRetriedAttemptIds`, `runtime/adaptation/flow-change/attempt-projection.ts`),
and every per-node check and downstream assertion passes over it, in a trial
and in a replay alike. A changed step that missed once and then held is
therefore not a contradiction. A failure that no retry followed still fails.

The retry after a patch the gate allowed unattended is what reads that permission.
`decideAutomationStudioAdaptiveRetry`
(`framework/automation-service/service/adaptations/adaptive-retry.ts`) takes it back off the run’s own
`runtimePatchAttempts` receipts, which carry `resumable`, `notResumableCode` and
`resumeFrom`: by the time `runRuntimeSession` reaches the retry the trial is
over, and the receipt is the only copy of its verdict left. A retry the verdict
declined to vouch for does not run, and the run detail records
`adaptiveRetry: { attempted: false, notResumableCode }`, so a person reading the
run afterwards sees which check refused rather than a bare stop. A retry that
does run starts at `resumeFrom.nodeId`, not at the Flow’s start node:
re-running a Flow from its beginning takes every side effect it had already
caused a second time. The caller fails closed on top of the decision, and adds
four codes of its own — `resume_decision_missing` for a receipt that never
answered the question, `resume_point_subflow_mismatch` for a point that does not
name the Subflow graph the retry would run, `resume_point_completed` for a Flow
the trial already ran to its end, and `resume_points_disagree` for two repairs
that vouched for different continuations.

A check that passed only because the seam feeding it is inert is read as
`unknown` by the resume decision rather than as a pass. The `records` check is
the one such seam today: nothing writes a declared minimum until extraction
does, so rows captured against no minimum still prove the change — they are a
real observation — but the check carries `records_minimum_undeclared`, and the
trial does not vouch for continuing on it. How many rows were owed is the one
unknown something later can answer, so it keeps its own code: a target override or
inserted steps held for the judged run carry on (`awaitsJudgedRun`), and only that
run's yes keeps them. What stays `check_unknown`, and refused, is what nothing later
can answer: a read that captured no rows, a count that cannot be read, an expected
state nobody evaluated. Another patch kind verified the same way declines under
`records_minimum_undeclared` itself.

The same rule governs the host’s answer about expected state. A host reports
`checkedConditionCount` beside `passed`, and `passed: true` over a short count
is its documented answer for "nothing I could look at said otherwise", not "the
evidence held" — the common answer when a condition names something the host
cannot be asked. The trial counts such an answer as `unknown`, so it never
becomes `expected_state: passed`, and a change whose evidence nobody looked at
is neither verified nor resumable.

### Iterating adaptations and their bounds

A recovery in an adapting run is a diagnosis, then an exploration that may
ask for evidence for as long as it keeps learning something, then a patch. No
stage has a fixed call count, and a small call count is not what bounds a
recovery. Iteration stops on the first of six guards, and each reports under
its own name:

1. **Estimated cost.** The run ledger refuses a call that would cross the run's
   estimated-cost ceiling (`llm_budget.run_cost_limit`). The ceiling is the
   Flow setting `adaptationPolicySettings.maxEstimatedCostUsdPerRun` when it is
   set, and the resolution's default total otherwise. It is a plain configured
   limit: nobody confirms it and nothing issues it.
2. **Tokens.** The ledger refuses a call that would cross the run's token budget
   (`llm_budget.run_total_limit`, or `llm_budget.run_output_limit` for output).
3. **The recovery deadline.** A recovery has one clock, started once when it
   begins: 600 seconds, which is also the most any recovery clock may be. An
   exploration it stops reports `recovery_deadline_expired`, as distinct from
   its own `wall_clock_expired`. The per-call timeout, 20 seconds by default and
   45 at most, still catches a single hung call.
4. **No count ends an exploration (t1049, t1057).** Three steps in a row that
   brought back nothing new used to stop an exploration `no_progress`, and its
   ledger stopped it at 24 actions (`action_limit`), 24 provider calls
   (`provider_call_limit`), the third attempt of one identical action
   (`repeat_window`) or the second refused action (`unsafe_action_blocked`). No
   such count ends anything now (user, 2026-11-24: "THERE SHOULDNT BE ANY
   ARBITRARY FUCKING CALL LIMIT THAT RANDOMLY JUST RESETS EVERYTHING"). The
   exploration hands its evidence loop loop detection's signal, as the
   answer-first rounds do, so none of the loop's own counts of turns, calls,
   looks, refusals or unusable replies ends it either. A repeat is caught by
   loop detection and the model is asked how to go on (`core.loop_decision`); a
   change of approach goes on in place. A refusal is shown to the model as the
   action's result and recorded by kind (`destructive_action_refused`,
   `out_of_scope_refused`), never as an ending. A stated lasting act on one
   target is still refused from its third landing: that is safety, not a count.
   The ledger keeps what was tried, how often an identical action was repeated
   (`repeatedActions`) and what was refused (`refusals`), on the exploration and
   its trace, as evidence. The outcome `no_progress` now means only that the
   loop ended on the model's own loop decision that it needs a person
   (`llm_evidence_loop.loop_ask_person`): nobody is asked in the middle of a
   Flow, so the exploration ends there with what it gathered.
5. **Unusable decisions.** A decision call that reached the provider and came
   back as nothing the exploration can act on is asked again rather than ending
   the exploration. That covers a reply that failed Core's checks (an
   `llm_output.` finding) and every provider failure that only spends the call:
   a malformed, invalid, truncated, or oversize reply, an unusable usage
   report, a timeout, a network error, rate limiting, or an HTTP 5xx. Each one is
   charged like any other call; a run of them ends nothing by its count (t1049).
   Any other failure, such as a refused budget, a pre-send
   refusal, a key Secret Keys would not release, or a provider refusing the
   request, ends the exploration.
6. **The patch reserve.** Before an exploration starts, the recovery reserves
   one call-sized reservation on the run ledger for each call that follows it
   (the patch, and a re-plan when one may come), sized on the largest call the run
   has already made (the diagnosis, which carries the same evidence and
   context) and priced by the provider under the per-call cost ceiling. It was
   sized on the token limits, which at the window profile made one held call
   the whole purse. The ledger refuses, on its ordinary codes, any exploration
   decision that would eat into that reservation, and the recovery releases it
   just before the patch. A reservation the run cannot afford is not taken, nor
   any part of it. Each held call is one pending call on the ledger, so when
   the resolution declares a call count the purse refuses the exploration's
   decisions on that count (`llm_budget.run_call_limit`) once only the held
   calls are left, and the patch still runs. The exploration has no call
   ceiling of its own (t1057).

No count of calls ends a run (t1056; user, 2026-11-24: no count of calls,
steps or iterations ends a round). The run ledger refuses a call only on its
dollar ceiling or its token ceilings (`llm_budget.run_cost_limit`,
`llm_budget.run_total_limit`, `llm_budget.run_output_limit`); a declared
`maxCallsPerRun` is stripped before the ledger sees it, and the 250-call
backstop no longer applies. A provider failure that is not transient
(authentication, an empty balance, a refused request) ends the run at its first
occurrence as a provider failure, named by its code; a reply the provider never
billed and that cannot be read joins the unanswered-calls outage rule. An
exploration has no count of decisions or actions either: loop detection steers
a repeating one, and the purse ends it.

Every call is itemized. The run ledger writes one record at the moment it
counts a call, so the records and the totals cannot disagree, and a recovered
run's detail keeps them at `metadata.llmGate.providerCalls`, beside the totals
in `metadata.llmGate.costAccounting`. This is the only place the evidence
decisions between the diagnosis and the patch are itemized, because they leave
no intervention. Each record carries its position, request ID, task kind, loop
stage, whether it was an `exploration` or an ordinary `run` call, prompt
version, provider and model, and its validation result with at most 16 issue
codes. It also carries `reported`, the provider's own figures with `null`
wherever the provider gave none, and `charged`, what the ledger put on the
run's account, whose `tokens` and `cost` say whether each came from the report
or from the reservation. A record never holds prompt text, response text, or a
diagnostic message. The receipt lists at most 250 calls (a bound on the record,
never on the run), and
`metadata.llmGate.providerCallsOmitted` counts any beyond that.

Routine result checks, their rechecks, and in-run or detached runtime recovery
share one run-owned canonical ledger. Per-call grants and temporary repair
cost windows keep their own limits without replacing the run's total. A later
incompatible narrower run profile refuses new paid dispatch. Continued runs
restore only settled, fully itemized, internally consistent receipts; omitted,
pending, malformed or unknown history is preserved and refuses another paid
call. A queued session with no prior execution or model evidence starts fresh.
Deterministic runs still record explicit zero use only when it is established.
The gate projection replaces its accounting fields from this ledger while
retaining recovery diagnostics; saving the same receipt never charges it again.

A re-author build retains its separate creation purse. Its private charged
receipt reports only that generation's own settled and pending reservations,
excluding carried spend and parent totals. The outer repair purse consumes
that charge once, including a conservative priced hold after a timeout, so
recoverable attempts retain their remaining grant. Reported free calls are
known zero; an unpriced, unreported zero hold is unknown. Pending or unknown
part costs prevent further parts. Provider-reported usage is never invented
from these charges, and these build receipts are not part of the runtime
ledger's itemized call list.

Evidence-guided Flow Bootstrap follows the same model. No count of its
decisions or tool calls ends its loop (t1056). No decision has a cost share: each is held
at its own worst case against the Flow creation's one purse
([One purse per Flow creation](automation-studio/llm-flow-bootstrap.md#one-purse-per-flow-creation)),
whose ceiling is the run's budget ($0.25 per task by default), lowered only by
a Flow limit a person chose and the Lab's scoped test ceiling (t1146). The
loop's count of decisions left only informs the model and drives the wrap-up:
it reserves the next decision at its worst case and counts the rest at what a
decision costs given what the provider's cache holds (`loop-budget.ts`); the
purse refusing a call is the only cost ending.
The loop stops a repeated request or a repeated observation with no change in
between. An unusable decision, or a completed plan that Core refuses, spends
that decision and the loop asks again. Three such decisions in a row, or fewer
when the loop allows fewer decisions, end creation as
`flow_bootstrap.evidence_unusable_decision`.

DeepSeek refuses a reply above a call's token limits, so no single call can
spend more tokens than it reserved.

### What a recovery may do that outlasts it

A recovery is capable by default and asks rather than refuses. It builds one
permission gate once its provider has resolved
(`runtime/adaptation/recovery/annotation/permissions.ts`), and the exploration and the
patch stage share it. The gate's authority is the run's own
`permittedConsequences` -- the classes the person allowed when the run was
started, passed on the run input -- plus the set the Flow's build stored as what the person's instruction asks for
(`metadata.bootstrapInstructedConsequences`), keeping an entry only while its
instruction is active and its text unchanged. A recovery never asks a model to
read the instruction again.

**Only a high-risk real-world consequence reaches that gate as something
refusable.** The gate is defined in `runtime/action-permission-requests/destructive.ts`:
`move_money`, `delete`, and `send_or_publish` are the classes the run's
`permittedConsequences` or a person's answer has to authorise; the instruction
asking for one does not (restored 2026-09-30). `modify_existing`
and `create_new` do not prompt merely because of their class. All five classes
remain on declarations and in the instruction/consequence cross-check, so the
narrow prompt gate does not erase an under- or over-declaration. On the repair
path the narrow gate is what makes a live repair possible at all: a target
override the gate permits carries `sideEffectPermission: "permitted"`, which is
the authorization both of the policy's side-effect lines ask for, so a repair
under `explore_and_adapt` may press a control that makes or edits something even
though `policy.allowExternalSideEffects` is `false` on every default policy. A
repair that would move money, delete, or send or publish, with no person's
permission for it, stops and asks (`permission_required`).

**`policy.allowExternalSideEffects` is no longer read on the recovery
exploration path.** The exploration is offered the domain's `mutate` options
whatever that flag says (`mutationsGovernedByPermission` on the harness-option
resolution), and never a `destructive` one. Each action the domain declares
with a lasting consequence is checked by the gate. The first one neither the
run's `permittedConsequences` nor the instruction covers ends the recovery: the patch call is not made
(`llmGate.patchSkippedCode: "llm.runtime_patch_permission_required"`), and the
run detail carries the request at `metadata.permissionRequest`
(`automation-studio.action-permission-request.v1`, `reason.stage: "recovery"`),
beside `metadata.llmGate.permissions`, which lists the classes `granted`,
`instructed` and `lapsed` (`granted` is the run's `permittedConsequences`). A
person's answer reaches the next run as that run's `permittedConsequences`.

Automatic person-needed questions mint a fresh opaque `person-needed.UUID`
identity for each new question. A node attempt identifier is local to its
execution and cannot identify a question in the project-wide conversation
store across repeated Flow runs. `raisedBy.attemptId` retains the originating
attempt; a durable resume keeps the already-persisted ask identity. Continue,
Stop, expiry and the per-run question cap retain their existing behavior.

**A request raised while exploring is put to the person, in the run's own
thread.** Where the run has a parking port bound -- every run that has a
conversation does -- the exploration opens the gate's request as the same
`permission` ask the authoring path uses, keyed by the request's own
`requestId`, and waits. An answer that allows it widens what the run holds,
the same check is asked again rather than answered a second time, and the
action goes ahead. A refusal, or nobody answering, ends the exploration on the
request, and one question is asked per exploration. Without a port there is
nowhere to ask and a request is terminal. Creation, a runtime failure and improving an existing Flow are three entry
points into one loop, so a question that parks a build and kills a repair is the
loop half-built.

**A repair that would lastingly act asks the same gate.** The patch schema a
model is shown requires `consequences` on each acting patch that may run
(`temporary_target_override`, `temporary_action_sequence`): Core's classes,
`[]` when the new target only opens, shows or chooses
(`runtime/llm/harness/runtime-patch-schema.ts`). A proposal in a
`diagnose_and_adapt` run runs nothing and is asked for none. Before a target
override runs, the patch stage (`runtime/adaptation/recovery/annotation/patches.ts`)
records a `permissionOutcome` on its receipt:

- `not_asked`: another check -- the domain's target check, a policy toggle,
  a host capability -- would refuse it whatever the person said, so it runs
  into that refusal and nobody is asked.
- `undeclared`: it said nothing about its consequences, so it does not run.
- `permitted`: it declared nothing lasting, or the run's
  `permittedConsequences` or the instruction covers every class it declared. It runs with `sideEffectPermission:
  "permitted"`, which is the explicit authorization both policy side-effect
  lines ask for, so neither applies (`runtime/adaptation/live-patch.ts`).
- `required`: a class nobody allowed. The gate raises a `flow_step` request at
  stage `recovery` ("To repair the step that failed, the Flow would press ...
  each time it runs"), naming the control the domain's target check described
  (`control: { name, kind }` on its answer) when that name was in evidence the
  model was shown. The receipt carries `permissionRequired: true`,
  `requestId` and `missing`; the recovery ends there, with
  `metadata.permissionRequest`, `llmGate.patchHeldCode:
  "llm.runtime_patch_permission_required"` and the resolution stage's
  `failureCode` of the same name.

`policy.allowExternalSideEffects` therefore no longer decides a target override
a recovery would run: the gate does. A direct caller of
`executeAutomationStudioRuntimePatch` that passes no `sideEffectPermission` is
still judged by the flag.

The model is told the same thing. On the diagnosis, on each exploration
decision, and on a patch call that may run, `policyGates` carries
`actionPermissions` -- the classes `permitted`, `granted` and `instructed`,
and Core's sentence that any other lasting consequence is asked for rather
than refused, and never makes a step unachievable -- in place of
`allowExternalSideEffects` and `requireApprovalForExternalSideEffects`. A
proposal-only patch call is still told the flag.

An exploration shows the model a tool that failed rather than ending on it: the
loop runs with `toolFailures: "observe"`, as a build does, and the gate's
request and the exploration ledger's clock stop it through its signal (no count does, t1057).

### Repair targets and their refusals

Every target override passes one check, whether it is saved as a proposal or
run as a live patch (`checkRuntimeTargetOverride` in `runtime/adaptation/live-patch.ts`).
Core first aims the override at the node whose attempt failed. It replaces a
different node the model named, and refuses the override when the failed node
is not in the current Flow. The bound domain's `validateTargetOverrideEvidence`
then judges the target against the evidence the model was shown. It receives
the failed action's node ID, definition ID, and `outputId`. The `outputId` is
the registered output the node dispatches: a policy action's
`parameterValues.outputId`, or the `outputActionId` a Flow Bootstrap wrote into
the node's metadata. It is absent where the Flow names neither. A recorded step
is always a `builtin.policy.action` node, whatever its verb, so `outputId` is
the only part of that identity that says which action failed. The domain may
accept the target (`matched`) or return one exact replacement (`resolved`),
which Core validates before using. Anything else refuses the override, and so
does a host that binds no validator.

A refusal carries its status, `absent` or `ambiguous`, and optionally a reason
from Core's closed vocabulary,
`AUTOMATION_STUDIO_RUNTIME_TARGET_OVERRIDE_REFUSAL_REASONS`. Core keeps a
domain's reason only when it is one of these words and drops anything else, so
a domain's own text never reaches an issue a person reads.

| Reason | Meaning |
| --- | --- |
| `action_not_repairable` | The failed action offers nothing a repair may re-point. |
| `parameter_not_offered` | The target names a parameter the failed action does not offer. |
| `parameter_missing` | The target leaves a required parameter unnamed. |
| `target_malformed` | The target is not a map of parameters to handles. |
| `handle_not_issued` | A handle is not one the evidence issued, and nothing else in it could stand in. |
| `handle_incompatible` | A handle names something the failed action cannot use, and nothing else in the evidence could stand in. |
| `handle_ambiguous` | A handle names more than one thing in the evidence. |
| `no_compatible_element` | Nothing in the evidence could fill a parameter. |
| `evidence_unrecognized` | The evidence is not a packet the domain issued. |
| `domain_check_unavailable` | Core's own: no domain check is bound to judge the target. |

The refused patch's preflight issue states the status and then, when there is
one, the reason's meaning and its code. The patch result keeps the refusal as
`metadata.targetOverrideRefusal`, and the run detail records every patch
attempt, refused ones included, in `metadata.runtimePatchAttempts`, each with
its `targetOverrideRefusal`. A refused override creates neither an adaptation
nor a change proposal.

## Canonical Node Definition Foundation

The optional trusted client effect contract and its retry/permission boundary
are described in [Trusted client action effects](automation-studio/client-action-effects.md).

New Flow authoring uses `AutomationStudioNodeDefinition` and the scope-aware
`AutomationStudioNodeRegistry`. The contract describes a node's identity and
version, display/category metadata, ports, parameters, source, availability,
behavior capabilities, runtime capability requirements, safety requirements,
and optional legacy scope. It supports framework built-ins, importer-native
nodes, trusted-local Code Nodes, composite Flows, and recording-derived nodes.

Existing `AutomationNodeDefinition` built-ins remain the executable registry
used by the current runtime. They are adapted into canonical definitions with
stable implementation keys; no executor behavior changes in this migration
slice. The adapter maps legacy Routine-category built-ins into the future
`flow` category while retaining their legacy scope metadata for compatibility.

Importers can provide a declarative `AutomationStudioImporterNodeManifest` for
their configured domain source root. Each importer node must be bound to the
same domain in both its source and availability metadata. Registry resolution
then requires an exact global/domain match plus any declared runtime
capabilities and permissions. A domain definition therefore cannot appear in
the global palette or another domain merely because its manifest is registered.

The manifest remains a registration boundary, not a dynamic-code loader.
Importer implementations execute only after the host explicitly binds a
matching package/version implementation bundle. The trusted-local runtime
checks grants, declared ports, timeouts, cancellation, output contracts, and
trace redaction. It is not a sandbox and does not contain hostile code.

## Legacy Task/Routine Flow Compatibility

`flows/authoring/model/flow-compatibility.ts` provides a pure, read-only bridge from the
current Task/Routine artifact catalog to canonical Flow-shaped entries. A
legacy Task becomes a private `migrated` Flow with recording evidence, signal
registry, and task graph provenance. A Routine becomes a private `migrated`
Flow with its referenced orchestration graph and task-list provenance.

`resolveAutomationStudioFlowCatalog` accepts a project scope, canonical Flow
artifacts, and the existing legacy artifact catalog. It returns a unified,
deterministically ordered list whose legacy entries are explicitly marked
read-only. It also assigns collision-safe synthetic IDs rather than reusing
the legacy Flow document's ID, keeping future canonical persistence separate
from the legacy source.

The resolver does not save, delete, or rewrite any artifact. Current runtime
execution and editor routes continue to use their legacy records until the
canonical Flow storage/API migration is introduced. This separation preserves
recordings, policy graph links, and recovery options while providing a safe
model for the later UI migration.

## Canonical Flow Persistence and Migration

Canonical Flows now persist as project-owned files under
`.fluxiq/artifacts/automation-studio/projects/{projectId}/flows/{flowId}`.
`flow.json` is the authoritative Flow document, `source/` contains generated or
code-owned Flow source, and `indexes/flows.json` is the lightweight list view.
The runtime may cache Flows in memory, but it reloads from project files after a
restart. SQLite-backed framework repositories are not the ownership layer for
Automation Studio Flows, recordings, proposals, or visual state assets.

The browser interaction model is summary-first and scoped. Opening a project
loads only the project chooser, hierarchy, Flow summaries, recording summaries,
runtime summaries, domains, and workspace layout needed to draw the shell.
Selecting a view, pane, tab, row, or graph node is local UI state and must not
write hierarchy preferences or trigger a project-wide reload. Workspace layout
and active-view state live in a dedicated external render store subscribed by a
memoized workspace boundary; they are not React state owned by the project-data
controller. A UI commit paints that boundary synchronously and schedules its
exact UI-cache write. Parent commits are gated by an explicit shallow input
vector, so overlay and chrome state cannot reconcile the workspace shell;
project-data changes refresh it only when a declared data reference changes.
Data hydration is never the mechanism that makes a selected view appear. Successful
creates, deletes, renames, router edits, settings saves, and recording/runtime
mutations update the exact local collection they affect, emit typed mutation
metadata, and let the project change feed reconcile matching entity caches.
Project opening snapshots the workspace preferences and hierarchy UI revisions
after reset. Late durable or cached hydration may update a surface only while
that surface still has the captured revision, so user tab/layout actions and
hierarchy selection/disclosure actions cannot be rolled back by background
hydration even when the project generation itself is still current.
Root summary refresh is reserved for explicit user reloads, project open, and
named recovery actions after a diagnostic says the feed event lacked enough
payload to reconcile locally.

`AutomationStudioService` exposes dedicated Flow operations:

- `createFlow`, `getFlow`, `saveFlow`, and `deleteFlow` operate only on
  canonical Flow artifacts;
- `listFlows` combines canonical Flows with explicitly read-only legacy
  compatibility entries;
  hierarchy projection resolves entries by Flow ID before generating rows,
  with the canonical entry winning over a legacy compatibility duplicate so
  every rendered tree item has one stable identity;
- `publishFlow` records an immutable published interface/version snapshot and
  its dependency digests with the project-owned Flow document;
- `listFlowPublications`, `deprecateFlowPublication`, and
  `inspectFlowDependencies` expose version history, non-destructive
  deprecation, callers, dependencies, and explicit upgrade candidates;
- `inspectFlowMigration` reports exactly what a legacy project would create;
  and
- `migrateFlows` writes canonical copies and a durable ledger while preserving
  every legacy source artifact unchanged.

The corresponding API endpoints use `programs.read` for list/get and
`flows.write` for authoring, publishing, deprecation, and inspection. None asks
for a PIN: a destructive endpoint is confirmed by the person's one-press grant
(see `automation-studio/persistence.md`).

Legacy compatibility is governed per project. Projects begin at schema `0.1`
in `compatibility`; Task/Routine writes return structured deprecation
diagnostics while reads remain available. After migration inventory, importer
coverage, and backup verification are recorded, an explicit schema `0.2` seal
locks legacy writes. The seal does not remove source documents or read adapters.
Policy-proposal approval now writes canonical recorded-origin Flows instead of
creating Task-owned Flow documents.

Migration is explicitly idempotent. A repeat inspection recognizes canonical
Flows by their Task/Routine provenance and reports `already_migrated`; it does
not create another copy. The legacy source itself is the recovery source and
its stable `backupId` is recorded in the migration ledger. There is no
automatic deletion or in-place rewrite. A partially completed apply records
blocked outcomes and can be safely inspected and rerun after the cause is
resolved.

Migration now creates a digest-verified legacy backup and a durable ledger.
Migration outcomes remain fixed; rollback adds only the lifecycle timestamp
`rolledBackAt` and a separate append-only audit event.
Rollback planning refuses to remove a migrated Flow if it was edited, published,
or lost its source provenance. Successful rollback removes only unchanged
canonical copies and appends an audit event; the legacy source was never
modified. See the [legacy retirement runbook](../operations/automation-studio-legacy-retirement.md).

## Pipeline Contracts

The pipeline stages have contract-only homes:

- `runtime/recording/normalization` owns `NormalizedTimeline`, checkpoint policy, normalization
  issues, and the `TimelineNormalizer` interface.
- `framework/automation-service/mining` owns mining windows, action-effect candidates, learned condition
  candidates, mining results, and the `SignalMiner` interface.
- `framework/automation-service/learning` owns the intermediate `LearnedTaskModel`, action clusters,
  learned effects, transitions, uncertainties, and the `TaskModelLearner`
  interface.
- `runtime/target-matching/fingerprinting` owns node scoring contributions, candidate scores, scoring
  context, the `FingerprintScorer` interface, and common element fingerprint
  matching used by recording mappers and native runtime output logic. It is
  published as its own package subpath,
  `fluxiq/automation/fingerprinting`, because a host that scores element
  candidates runs where the elements are and may have no Node runtime at all.
  The folder therefore holds no runtime imports, and a test inside it fails the
  build if one appears. See [package boundaries](package-boundaries.md).

## Validation Boundary

Automation Studio has lightweight validation helpers for the first slice:

- `validateRecordingSession`
- `validateSignalRegistry`
- `validatePolicyGraph`

The validators catch structural issues such as duplicate IDs, non-increasing
timeline sequences, invalid weights, invalid edge probabilities, missing edge
targets, empty condition groups, and note links that no longer resolve.

Validation should run before later stages consume an artifact. The intent is
not to prove that a policy is correct, but to prevent malformed evidence from
flowing into normalization, mining, graph generation, or runtime execution.

## Program Workspace UI

Workspace composition, hierarchy behavior, project lifecycle, scoped store
ownership, typed view hosting, domain view boundaries, browser-neutral cache and
synchronization, style ownership, and UI performance contracts are documented
in the [workspace and authoring UI guide](automation-studio/workspace.md).

The web workspace is a long-lived client application. It publishes a project
shell and visible selection synchronously, then hydrates bounded summaries and
selected detail asynchronously under an abortable project-generation guard.
Project-scoped external stores use selector-aware subscriptions and atomic typed
transactions so unrelated data or view changes do not rerender the whole
workspace.

`AutomationStudioLive.tsx` is now only the client entry facade. The modular live
composition wires project-scoped stores, domain runtimes, workspace regions,
and overlays; domain views remain owned by their feature directories.

Canonical views have one typed definition containing ID/aliases, metadata,
availability, lifecycle, cache schema, functionality, and host binding. The
workspace resolves the definition and component host at render time instead of
eagerly constructing every view or passing all domain data through an aggregate
renderer. Hidden warm views follow their declared mount policy. Retired Config
and proposal-workbench IDs are migrated when context permits or render explicit
recovery UI; they never become parallel current views.

Current editor vocabulary is Flow-first. Legacy Policy document adapters,
persisted renderer discriminants, scope/family values, CSS hooks, and deprecated
aliases remain compatibility boundaries rather than current product concepts.
Browser performance certification is pending until the manual profiling and
scale procedures pass on documented hardware.

## Canonical Persistence

Canonical storage ownership, recording pipeline documents, Flow artifacts,
adaptation compatibility data, and runtime-session persistence are documented in
the [persistence guide](automation-studio/persistence.md).

A service constructed with no `dataDir` or `storageRootDir` --
`new AutomationStudioService()`, the public default -- is in memory: it keeps
its project catalogue and recordings for its own lifetime and writes no project
file. `AutomationStudioProjectPaths` refuses to name a file without a root,
because a path joined onto an empty root is relative to the process's working
directory, where the default service used to leave partial `indexes/` and
`recordings/` trees. Production always passes a root.

## Flow-first Authoring UI

Automation Studio presents one **Flows** tree for project automation. Creating a
Flow writes the canonical Flow repository directly; users do not choose between
Task and Routine authoring modes. A top-level Flow owns Router, Subflows,
Instructions, Recordings, Adaptations, Runtime Debug, and Settings. A Subflow
owns its Nodes editor and scoped supporting objects, but routing remains a
top-level Flow responsibility.

The shared Flow editor owns graph node and edge edits. Settings own typed
identity, execution, LLM, adaptation, interface, error, variable, visibility,
and capability configuration. Instructions are first-class scoped objects.
State is a global inspection view that can follow a Flow, Subflow, recording,
node, or run without becoming a Flow hierarchy object.

The project workbar owns project-level undo, redo, play, pause, stop, and Save
Project controls. Graph canvases publish active history commands to that bar
instead of rendering a competing graph-save button. Save Project authorizes
once and saves every dirty mounted editor in the open project, including Flow
or Subflow Nodes, Settings, and Instructions, while workspace/hierarchy
preferences continue through their debounced persistence path. Authorization
uses the in-product modal exclusively; registered editors receive that same PIN
without opening native browser prompts. A failed editor write keeps the modal
open and reports the persistence error instead of presenting a false success.
The active graph editor supplies its current node and edge refs directly to the
save command; deferred draft/recovery publication is never used as the save
payload, so an immediate save cannot persist the preceding editor snapshot.
A returned
Subflow graph is reconciled with its immutable parent Flow/Subflow ownership
metadata so saving nodes cannot temporarily detach or hide the Subflow UI.
Successful graph writes also replace the session's Flow-detail cache. Summary
refreshes and older detail responses cannot replace a newer loaded graph, and
explicit reload bypasses the cache. When project hydration has only a
summary-only Flow stub—or a selected Subflow backing graph is not in the
summary collection—Subflow navigation hydrates that owned graph before opening
its Nodes view, and the active connector refreshes stale canonical summaries by
ID through the bounded `get-graph-viewport` v2 API. The server
imports a legacy monolithic graph into project graph storage when necessary;
the browser follows cursors, composes the bounded pages, and never calls the
retired `get-flow` document endpoint. Summary-only cache entries are never
accepted as hydrated graphs. The Nodes surface remains in a loading state
instead of initializing an empty canvas, then exposes the request error and an
explicit retry action if detail hydration fails. Subflow Settings loads parent
Flow ports and settings through `get-flow-metadata-detail` rather than the
retired full-document read.

Generated Subflows and nested Subflow categories are true hierarchy containers.
Their disclosure controls remain user-operable even while a Subflow is the
active graph. Router empty state creation resolves the generated Subflows
container by its canonical flow-structure marker, so it uses the same typed
creation transaction as the hierarchy add menu. Subflow Settings treats its
main record as required and ancillary parent/instruction/router data as
independent requests; a transport failure renders an actionable error rather
than leaving the Settings view in a permanent loading state.

Adaptations are the current user-facing review surface for LLM-assisted changes.
Legacy proposal records and view IDs may remain for persistence compatibility
and explicit read-only recovery, but proposal generation is not a current
navigation object or current authoring workflow.

Existing Task and Routine artifacts may still be exposed through explicitly
labelled, read-only compatibility paths. Migration to a canonical Flow is an
explicit operation; normal Flow editing must not silently mutate a legacy
source.

## The subflow library

A project's saved, versioned subflows: searched, run at no model call, and called
by a pinned version from any Flow in the project. See
[The subflow library](automation-studio/subflow-library.md).

## Published Flow composition

Publishing a Flow creates a digest-backed immutable snapshot of its graph,
typed interface, scope, and declared errors. Automation Studio can project that
snapshot into a composite node definition for projects in the same scope. A
Call Flow node pins the target Flow ID and semantic version, so later draft
changes cannot alter a caller unexpectedly.

Ordinary Flow saves cannot create, rewrite, truncate, or change publication
history. Only publication lifecycle endpoints may append or deprecate versions.
Published snapshots pin every resolved non-composite node-definition version;
unknown, out-of-scope, or version-mismatched definitions block publication.

Composition validation rejects missing or deprecated versions, invalid or
incomplete port bindings, unavailable/private targets, missing runtime
capabilities, and direct or indirect dependency cycles. Call Flow uses explicit
input, output, and error bindings; child ambient inputs are never injected.
The runtime applies caller retry policy, propagates cancellation and remaining
deadlines, and retains the child trace plus exact target Flow/version/digest on
the parent call-node attempt.

Same-scope calls require a public pinned target. Domain-to-global calls may use
only globally available capabilities. A global-to-domain call requires both an
explicit per-run domain grant and the importer runtime actually bound to that
domain; naming a domain Flow cannot acquire its capabilities. The editor lists
publication history, dependencies, callers, and reviewed upgrade candidates.
Upgrading changes the pinned version only after confirmation and leaves the
caller dirty until it is saved.

## Client Gateway

Pairing, trust, transport, external recording clients, and host action dispatch
are documented in the [client gateway guide](automation-studio/client-gateway.md).

## Domain Boundary

The core model does not assume screenshots, DOM nodes, games, browsers, pointer
events, or any private domain behavior. Those are domain implementations of
generic concepts:

- observations produce state signals;
- actions dispatch through declared action channels;
- notes remain first-class evidence;
- policy nodes decide when an action is eligible, ready, successful, failed, or
  unsafe to continue;
- evidence references preserve the path back to recordings, notes, mined
  signals, generated nodes, and runtime attempts.

Host projects own domain-specific adapters, recordings, generated policies, and
runtime artifacts.

## Domain IO execution boundary

An importing repository registers domain inputs and optional outputs through the
framework IO registry. Inputs are classified as state, event, telemetry, or
action. A recorded action becomes executable only when that input explicitly
binds to a registered output ID. The generated policy stores that output ID and
payload, not an arbitrary event type or host script.

During a runtime session, Automation Studio resolves `builtin.policy.action`
as an output dispatch effect. FluxIQ validates that the output is registered
for the active domain and calls its importer-owned `dispatch` adapter. Output
definitions supply the editor-facing title, description, schema, capabilities,
and safety metadata. The framework therefore remains neutral about whether an
output ultimately uses a browser API, RPC, hardware device, or another runtime.

An action input bound to an output remains a live stream during runtime. It is
not eligible as policy state, but the generated output node awaits that input
as confirmation after dispatch by default. A missing confirmation fails the
node after its configured timeout; importers may explicitly disable confirmation
for intentional fire-and-forget outputs.

## Near-Term Build Order

The next Automation Studio slices should build on the first contracts in this
order:

1. Persist canonical recordings, registries, and policy graphs through the
   Automation Studio repositories. Done for in-memory canonical repositories.
2. Add a conservative timeline normalization pass using the normalization
   contracts.
3. Add fingerprint scoring over `StateSnapshot` and `PolicyNode` conditions.
4. Build the minimal runtime controller around node scoring, action dispatch,
   expectation tracking, retry, and recovery.
5. Add deterministic mining stages for action windows, change detection,
   relevance scoring, and learned requirements.
6. Introduce the learned task model between mined evidence and generated policy
   graphs.

## Parked run deadlines

Durable runtime sessions parked with `expiresAtMs` arm a deadline when written or read; overdue records encountered after restart settle immediately. Expiry persists a failed session and an expired ask before emitting the original ask's `timed_out` row. It preserves the timeout route in the attempt without executing further actions. Indefinite waits remain open. Deadline writes, cancellation, and session persistence share a per-run lock; a failed deadline write reports failure and retries without resolving the card. Unconfirmed parked settlements retain their original and terminal snapshots while the service is alive, so a session-file write followed by an index/detail failure retries the complete persistence path before resolving the card. A retry proceeds only when the stored session still matches one of those snapshots; newer work is never overwritten. Closing the service removes its timers and waits for in-flight persistence.

Project deletion blocks deadline writes, waits for in-flight session writes, and persists cancellation of parked sessions before settling their asks and removing project records. If removal fails, the original error is retained, and waits already cancelled remain cancelled. Waiting records whose cancellation failed retain their deadlines.

## Parked run deadlines

Durable runtime sessions parked with `expiresAtMs` arm a deadline when written or read; overdue records encountered after restart settle immediately. Expiry persists a failed session and an expired ask before emitting the original ask's `timed_out` row. It preserves the timeout route in the attempt without executing further actions. Indefinite waits remain open. Deadline writes, cancellation, and session persistence share a per-run lock; a failed deadline write reports failure and retries without resolving the card. Closing the service removes its timers.

Project deletion blocks deadline writes, waits for in-flight session writes, and persists cancellation of parked sessions before settling their asks and removing project records. If removal fails, the original error is retained, and waits already cancelled remain cancelled. Waiting records whose cancellation failed retain their deadlines.


### Executing Core build identity

`get-runtime-build-identity` is an authenticated read endpoint (`programs.read`) also explicitly allowed for restricted paired clients. It projects only the immutable build descriptor captured by the actual Automation Studio service at construction and the hash of requested reached artifact contracts. A retained Next global service cannot claim a newer route module or files written after it was constructed.

The owning Core build generator embeds executing fluxiq/contracts JavaScript hashes and writes an ignored disk stamp with source freshness. Its `reader-payload-v1` digest normalizes only the reader's embedded payload literal; every surrounding reader byte remains hashed. This is a normalized artifact digest, not a raw full-dist checksum. Missing/malformed identity refuses admission. It certifies Core service/contracts artifacts, not the separately built client-gateway-websocket adapter or downstream host module.
### Build cancellation and extension Stop

> **Removed in t1114.** FluxNodes are the only way to use FluxIQ Core (user, 2026-11-30). The program endpoints named below that built, ran, stopped or held work -- `cancel-flow-bootstrap`, `cancel-runtime-session`, `pause-runtime-session`, `resume-runtime-session` and `get-runtime-run-control` -- are gone; a FluxNode run (the FluxNode API, its `runs/{id}/stop` and `runs/{id}/control`) does that work for every client. The passage below is kept as history.

`cancel-flow-bootstrap` is an authoring endpoint under `runtime.control`, scoped
by project and Flow. It requests cancellation of every already-active or queued
build of that Flow; no active build answers `cancellationRequested: false`.
It does not revoke permission or delete a Flow. A paired browser may call this
endpoint through the existing restricted program-route allowlist.

Build controllers register before database/lock waiting. Their scoped signal
reaches provider calls, domain tool dispatch, permission/person-needed waits and
judging. Cancellation checkpoints refuse subsequent dispatch and a late result
before proposing a change, including after awaited proposal validation. A
cancelled build reports `cancelled: true`; the chat and activity say the build
stopped, rather than saying it is ready. A run's reauthor build shares this
controller and inherits the run's abort signal.

Stop is cooperative. It prevents later dispatch/promotion but cannot undo effects
already dispatched to an external system. Providers/tools that ignore AbortSignal
may finish their current work; their late result cannot authorize another action.

### Trusted loaded-module identity

`bindNativeNodeRuntime` accepts an optional bounded `TrustedModuleBuildIdentity` supplied by trusted host registration. A focused service-owned registry captures a frozen descriptor before the runtime assignment. The diagnostic exposes active loaded identities under its existing read permission; it does not inspect latest host files. Rebinding a changed descriptor on the retained owner refuses before registration; legacy unstamped binding clears active identity but preserves the original anchor. This additive signature preserves legacy callers while preventing them from attesting missing provenance. Downstream uses the seam for its independently bundled host; it does not attest the web server websocket adapter or establish transport authorization.
