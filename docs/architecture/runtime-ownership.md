# Runtime Ownership

Core owns every executable capability. Automation Studio is a controller program: it registers the endpoints a person's client calls and calls the framework to do the work. It holds no execution, authoring, verification, persistence or orchestration of its own.

| Owner | Responsibility |
| --- | --- |
| `flows/executable` | Rich graph, node/edge, interface, region, composite and execution DTOs without a project persistence envelope |
| `components/automation` | Neutral node definitions, registry, action effects and consequences, processing and parameter contracts |
| `engine/automation` | Graph/node execution, frames, lifecycle, state routing, retries, target reacquisition, trace privacy and resume |
| `runtime/automation-host` | Domain host ports, execution facts, resource/control contracts and opaque domain observations |
| `runtime/interaction`, `runtime/action-permissions`, `runtime/parking` | Questions, permission request contracts, parked-run carry and settlement |
| `runtime/action-permission-requests` | Action consequences, the permission gate, what each action declared, the cross-check against the person's instruction, and the request a run carries to a person |
| `runtime/automation-parking` | Parked-run, ask and permission-ask carry bound to the conversation |
| `runtime/repeat`, `runtime/reference-time` | Repeat observations and a fixed execution reference time |
| `runtime/activity` | Structured runtime activity and scoped presentation ports |
| `runtime/automation-activity` | The live activity stream of a build or run: hub, scope, emitters, the evidence-loop observer and screened model messages for decisions, checks and repairs |
| `runtime/conversations` | The conversation thread, its store and writer, how a person's message is read as an instruction, and the capabilities Core runs itself when chat chooses them |
| `runtime/target-matching` | Neutral matching contracts, aggregation and state identity; domain scoring supplied explicitly |
| `runtime/models` | Provider transports, model catalog/limits, usage/pricing, secret-resolution ports and retry/error mechanics |
| `runtime/agents` | Model-call budgets and settlement, scoped allowances, tool-call identity/usage, repeated-state tracking and bounded iteration |
| `runtime/llm` | The Flow-building model loop: harness, evidence loop, decision handlers, repeat guard, purse, model-facing text and provider contracts |
| `runtime/loop-limits` | Round, duration, ending-time and evidence-loop limits for a build |
| `runtime/flow-authoring` | Flow bootstrap, drafts, versions, authored metadata, candidate trials and domain build state |
| `runtime/result-verification`, `runtime/result-control` | Verification of a run's result, the result checks (`result-verification/check-*`) and their authorization, and actionability reads |
| `runtime/adaptation` | Recovery, live patches, Flow change verdicts, adaptation confidence, exploration reduction and training modes |
| `runtime/project-agents` | The supervisor, builders and repair agents, and the build record they share |
| `runtime/recording` | Recording normalization, gateway trace, policy models and the recording controller |
| `runtime/native-nodes`, `runtime/output-dispatch` | The domain implementation bundle and its hooks; preparing an output action for a domain's target |
| `runtime/automation-runtimes` | Internal runtime-bundle registry foundation: immutable selection metadata, identity-preserving fallback slots, atomic validation and a project-authority fallback guard primitive; service selection and guard call-site integration are still required |
| `framework/automation-service` | The automation service: the project, Flow, run, recording, dataset and conversation operations every endpoint calls; the executor wiring, node pack and the public `fluxiq/automation` entry |
| `framework/persistence/automation` | Project catalog, canonical stores, schema migrations, indexes, ownership and the state index |
| `api-contracts/automation`, `@fluxiq/contracts/automation` | Endpoint names, request and response contracts, and the browser-safe shared contract |
| `flows/executable/dsl` | Declarative executable Flow source and compilation; the automation service stamps its persistence envelope |
| `flows/authoring` | The authoring model (recordings, evidence, policies, state) and the Flow source language behind `fluxiq/automation-studio/dsl` |
| `programs/automation-studio` | A controller of the framework: `api/` registers each endpoint with its permission and resource and makes one call to the service; `ui/` holds view state; `metadata.ts` and `index.ts` are the catalog entry and the public entry |
| `packages/ui-components` | The chat UI as plain DOM and CSS behind ports; clients supply the transport |

The existing simple `FlowDocument` engine remains compatible. The mature executable graph has a different contract; the ownership move does not convert stored documents or replace its execution behavior with the simpler engine.

A full stored Flow document is structurally assignable to the execution contract. The engine does not require editor timestamps, project storage ownership or publication history to execute a graph; the automation service composes those concerns around framework execution.

Host contracts do not import the engine. No framework area imports Studio, including erased type imports and tests: `importBoundaries` in the structure audit's configuration stops it, and only the program catalog composes Studio. Presentation is supplied per run or scoped context; pure execution can run without a panel.

[Pure data processing](pure-data-processing.md) lives in the portable component
layer. Framework pipelines reuse those operations while retaining their I/O;
component operations never import framework pipeline services.

## Input binding and graph-entry evidence

`runtime/input-basis` owns authenticated normal-input revisions; the service's
`input-basis` adapter persists their exact private snapshots and authoritative heads.
An input lease proves a stored binding, not that execution used it.

`engine/automation/input-use` supplies optional graph-entry evidence through an
explicit run session and a methodless opaque handle. Internal engine integration
prepares an authenticated copy and uses that same dictionary to initialize actual
working values. It retains full private child-boundary inputs before public frame
projection and checks the child handoff at entry. Only the owning session associates
the real execution traces with closed `graph_entry_inputs` observations.

Missing authority, active secrets, unsupported values, stale producers, foreign
handoffs and seeded continuation remain unknown. An initially unknown observation
cannot become sealed later. Cancellation invalidates proof and closes live leases;
final freshness cancellation preserves any trace and landed-act evidence already
produced. Late cleanup failure cannot create an unhandled rejection or replace the
settled execution. With no input-use handle, ordinary execution keeps its timing and
input behavior.

Node invocation (`input-use/node`) records one private event per actual callback an
attempt makes: builtin `execute`, the native callback, the composite callback and the
Call Subflow helper are each their own event, and each retry is captured again after
its own target refresh. Just before the chosen callback, the engine snapshots the
exact input/parameter pair it would pass. It asks the authority's optional `node`
method for a lease over that pair, and passes the lease's exactly equal copy into the
real callback, including as the native/composite node's `parameterValues`. Only that
invocation seals `node_invocation_values`, and only if the lease is still current
afterwards and the frame's own graph entry is still sealed when the frame publishes.
A missing `node` method, active secrets, rows the run captured (checked by identity on
the original objects), unsupported values or a mismatched copy leave the event unknown.
The callback then runs synchronously on the original pair, with no copy and no added
await. Missing bindings, pinned-version refusals and non-executable nodes make no
event, and a cancellation during the proof never reaches the callback. The session's
read-only `readNodes(trace)` returns the closed events, which are labels plus
component evidence. They cover neither the live variables/iteration/clock/random/
expectation ports, native implementation entry after declared-port filtering, emitted
effects nor child entry (t905 C2/C3), and they make no whole-execution claim. The
service authority does not implement `node` yet, so every production node event is
`authority_unavailable`.

The service's producer adapter, `framework/automation-service/service/input-basis/execution`,
is the only authority wired to it. A run opts in by opening one session through the
typed seam `AutomationStudioInputUseExecutions.of(service)`, which reads only the
service's public project paths, project store and run datasets (so `service.ts` gains
nothing), with a scope its own authenticated owners resolved and the
layers it actually assembled (`inherited`, then `caller`); nothing is attached by
default, and a run with no session adds no await. A root entry seals only when its
exact effective dictionary is the overlay of those layers and every layer's declared
origin authenticates: `request` is the operation's own authenticated channel, and
`revision` (a root input from an earlier run) must reopen as the current head of its
slot, under the same project, task and principal, with an execution copy exactly equal
to the layer. Each layer is issued in its own owner slot and becomes the entry's
producer, so a changed layer advances the entry even when the effective values are
equal, and a layer changed during the run withdraws the seal at completion. A layer
with no origin, an unattributed key, root declared defaults, a stale, forged or
foreign revision, an active secret context and a seeded continuation all stay unknown;
nothing is inferred from a value's shape or from its looking nonsecret. `flow-run`
reports its run's closed observation through its optional `inputUse` port, and
`runtime-session/graph-options.ts` carries a session's port and forwards every extra
field the engine adds to a native dispatch, so a later per-attempt port reaches the
native runtime without editing that wrapper.

Answer First's saved-Flow stage (`service/answer-first/attempt/flow-stage.ts`) is the
production caller that opts in. Its scope comes from authenticated owners only:
the attempt's project, its task id, the principal the generation was made for
(`caller.actorUserId`, which the server sets from the authenticated session in
`flow-bootstrap-requests/generate.ts`, or a FluxNode's owner, read with the same
validator the service read the request with), and the producer id
`answer-first.flow-run`. No request body names any part of the scope. The stage keeps
the closed observation, a sealed reference or an unknown code and never a value, on
`flowRun.inputUse`. Caller inputs therefore seal as the caller layer's single producer,
while a run inside a run-secret context (a FluxNode run with a secret input) seals
nothing; either way the run executes and answers exactly as it would without a
session.

The adapter grants no child fork: a child's inputs come from values produced after
entry, and no durable child-occurrence slot or callee-to-executable correspondence
exists to authenticate them. Nothing here is a replay exemption. It does not prove
later resolved/default/wired/refreshed node inputs, secret continuity, durable child
occurrence identity, result correctness or whole-execution equivalence. Those require
their own authenticated consumption and service integration.

## FluxNode execution identity

A FluxNode's name and spec hash identify the task and its learned Flow. Its lasting acts belong to an execution within that task: a fresh run gets its own `actScope`, and an idempotency key in the trusted caller/project namespace durably allocates an opaque execution scope. Request comparison replaces declared secret input positions with their binding pointers before hashing; non-secret request fields remain significant. Secret values, including guessable hashes of them, do not enter the scope or its stored request comparison. A changed non-secret request conflicts across restart; rotating a supplied secret preserves its binding identity.

A resume keeps the execution scope and original task key. Explore mode has a separate task per execution, so a continuation finds its own exploration without replacing the normal learned Flow. Run IDs, event streams and resume handles remain process-local. After a Core restart, retrying the original idempotency key can recover its durable execution scope and act history; it does not recover the previous run's handle or event stream. The scope and task key are internal caller options, absent from the HTTP run request.

While holding execution ownership, launch durably binds the original task key, resolved root spec and reachable named target versions before admitting the run. A pin change keeps that task key. A changed resolved root or target manifest on a keyed restart is refused before admission, preserving the old execution's acts. A running pipeline resolves calls through its admitted versions; a fresh parent resolves current versions. All reachable named targets must exist before admission, including those in nested pipelines; recursive declarations are visited once. An explicit target hash keeps precedence over the manifest.

Answer First's existing task memory owns `actsByScope`. Every scoped act write saves both the latest task record and that execution's record in the same serialized update; the scoped write must succeed. Completion marks the matching execution's landed acts done in the same task update. Entries are read by own property, independently of the bounded attempt-provenance list, so another execution or a Core restart cannot replace their ownership. The task-memory reader accepts older files without the additive field. Unscoped chat keeps its existing task-based carry rule and best-effort task copy.

Task memory and its attempt index serialize each whole document read/modify/write at the storage owner, including across service instances and processes. Layout v2 uses the existing program-document SQLite transaction and its supplied read/write port. Legacy JSON keeps its existing path and envelope, with a separate data-free SQLite guard for each document under `.document-locks/<filename>.lock/`. Those ignored runtime guard databases hold no task, request or dataset values, and SQLite releases a crashed process's transaction. A guard lasts only for that document update; another legacy task can update independently. Scoped reads and replacements refuse unreadable execution state, and the launch checks it while holding execution ownership before admission. Legacy unscoped recovery remains available.

Pipelines keep only `pipelineSourcesByScope` snapshot references and counts in task memory. The existing immutable dataset owner stores the original enumeration and lineage, assigning each occurrence an opaque UUID even when rows have equal values. Rows commit before the reference, and both commit before a mapped lasting act can start. Continuation reuses that enumeration across reorder, changed fields and restart; a fresh parent scope fetches fresh data. Input sources keep caller-input pointers, and private dataset sources keep immutable dataset/cell references, so supplied secrets can be rebound without copying secret values or their hashes into snapshots. An ephemeral Flow source that cannot provide a secure binding for a declared secret is refused before admission. Mapped child scope identity uses the preserved occurrence and lexical call step, independently of row values and current target positions.

Exploration and replay await the owning act record's durable settlement before returning evidence or allowing the next decision. A persistence failure propagates; if dispatch also failed, both causes are retained. A later whole-record replacement supersedes an earlier persistence failure only after the later write commits in order.

Every launch, including an unkeyed resume and a pipeline child, claims its execution scope before admission. Atomic exclusive-create owner files contain only opaque tokens and process/machine metadata; release compares the token. A verified dead process on the same machine can be recovered under an exclusive recovery guard. Live, foreign, unknown or unverifiable ownership fails closed before a new run starts, and a crashed recovery guard stays closed. This assumes a filesystem with atomic exclusive create and consistent reads; neither a clock timeout nor PID reuse proves an owner dead. Concurrent duplicates in one facade join its held run.

A standing caller permission scope supplies the act grant directly. The attempt checks its consequences and sites without calling a model to infer permission already supplied by code. Unscoped callers retain instruction-derived permission behavior. This changes neither the run wire protocol nor the process-local lifetime of run/resume handles.

## One serving process per data root

A data root is served by one process at a time. Each server holds state that no store carries (activity, pairings and live sessions, run control) and caches what stores carry (IAM decisions, the identity directory, conversation signals); the in-process signals that keep those caches true are complete only when every write happens in the same process. `server/data-root-owner` enforces it.

- **Who claims.** The web panel claims in `initializeFluxIQWebRuntime` (`apps/web/src/lib/fluxiq.ts`) before its first instance opens; `fluxiq dev` claims in `runDev` before `openHostInstance`; offline `fluxiq accounts` claims for the length of its command. A claim is shared by every caller in one process, including Next's separately bundled copies of the module, through `globalThis`.
- **The owner file.** `<root>/.fluxiq.owner`, created atomically: the record is written to a draft and hard-linked into place, which fails when the name exists, so the file is never half-written. It sits beside `.fluxiq`, because any entry inside a fresh `.fluxiq` would make `inspectFluxIQStorage` read the root as v1. It holds an opaque token, the role, process id, operating-system start time, platform, a hash of the machine id, hostname and claim time, and no data or keys. Removal moves a record aside and compares its token before deleting it, putting back a record that is not the expected one.
- **Heartbeat.** The holder touches the file's modification time every 5 seconds while the file still carries its token. A missing file is written again (atomically, so it cannot replace a newer claim); a deleted root stops the renewal quietly, since nobody can serve it.
- **Settling an existing owner.** On the same machine, the recorded process is checked by id and start time: refused while it runs, reclaimed at once when no such process exists or the id now belongs to a process started later (PID reuse, a container's restarted pid 1). Any other owner (another machine or container, an unreadable start time or owner file) is watched for 20 seconds: refused if its modification time changed, reclaimed if it did not. Only a change is compared, never a value, so clock skew between hosts is irrelevant. A container recreated after a crash therefore takes its own root back, and a live holder anywhere still refuses a second server.
- **Reclaim guard.** Replacing an abandoned record happens under `<root>/.fluxiq.owner.reclaim`, created the same way, so two claimants that both found the record abandoned cannot both win. A guard left by a claimant that died mid-reclaim is removed at once when its process is checkably gone, otherwise once it has sat unchanged for the stale window.
- **Fencing.** A holder that finds another token in its file at renewal was frozen past the stale window while another process took over. It stops serving at once: the default ends the process with exit code 1 and a plain message.
- **Refusals.** `FluxIQDataRootHeldError` (`code: "fluxiq.data_root_held"`) names the root and the holder: `Cannot start <role>: the FluxIQ data at <root> is already being served by <holder role> (process <pid> on <host>, since <time>).` The holder is `live` (checked on this machine) or `renewing` (watched). `fluxiq dev` prints it without a stack and exits 1; the panel's instrumentation exits 1 on it, as on any other startup failure, because `next start` keeps listening after a failed `register()`; offline `accounts` adds how to reach the live server through the provisioning listener.

Assumptions: the filesystem offers atomic exclusive create (hard links where available) and consistent modification times between its clients. A holder whose event loop is blocked for longer than the stale window can lose its claim to a claimant on another host; it then exits rather than serve beside the new holder. Operator detail is in [self-hosting](../operations/self-hosting.md), "One Server Per Data Volume".

## Studio is a controller

`packages/fluxiq/src/programs/automation-studio` holds four things and nothing else:

- `api/`: endpoint registration (`handlers.ts` and `handlers/`). A handler names its permission, resource and classification, reads its request, makes one call to the automation service and shapes the reply.
- `ui/`: view-state contracts for the panel.
- `metadata.ts`: the program catalog entry.
- `index.ts`: the entry published as `fluxiq/automation-studio`.

The `program-controllers` rule in `scripts/structure-audit/rules/program-controllers.mjs` enforces it. A source file in the program outside those entries fails the audit, and a function longer than 20 lines is counted and ratcheted, because a handler that long has logic in it that belongs to the framework. The 20 lines is a threshold the audit uses, not a product rule; `register*` functions, which are tables of endpoints, do not count. A new capability goes in the framework area that owns it, even when Studio is its only caller.

Handlers reach the work through the service. Request-shaped operations too large for a handler live in `framework/automation-service/service/`: `flow-bootstrap-requests`, `run-requests`, `conversation-requests`, `flow-instruction-requests` and `flow-settings-requests`.

## Public entries

Automation:

- `fluxiq/automation` and its subpaths (`/nodes`, `/action-effect`, `/actionability`, `/testing`, `/fingerprinting`, `/llm-models`, `/action-permissions`, `/panel-capabilities`, `/candidate-authoring`, `/evidence-build-scope`) are the automation runtime. `fluxiq/automation` is node-only; the browser-safe subpaths are listed in [package boundaries](package-boundaries.md).
- `fluxiq/automation-studio` is only the controller: its endpoints, view state and metadata.
- `fluxiq/automation-studio/dsl` (and `/dsl/generator`) is the Flow source language. It keeps this name because saved Flow source contains that exact import.
- `@fluxiq/contracts/automation` is the shared, browser-safe contract.

Also:

- `fluxiq/components/automation` and `fluxiq/components/automation/action-effect`;
- `fluxiq/flows/executable`;
- `fluxiq/engine/automation`;
- `fluxiq/runtime/target-matching`;
- `fluxiq/runtime/automation-host` for the domain host boundary and execution DTOs;
- `@fluxiq/contracts/runtime` for failure/actionability contracts and strict parsers.
- `@fluxiq/contracts/records` and `@fluxiq/contracts/recording-capture` for data/capture contracts;
- `fluxiq/runtime/models` and `fluxiq/runtime/agents` for generic model-backed execution;
- `fluxiq/flows/executable/dsl` for declarative executable compilation.

Exported names keep the `AutomationStudio` prefix, whichever area defines them. Schema discriminators, graph fields and stored target payloads are the same in every area.

The rich executor owns retry floors, lasting-act uncertainty protection, stale-source reacquisition, lifecycle handling, record withholding and partial-run behavior. The service may bind a presentation/classification adapter while domains provide their concrete host behavior.

`captureStateSnapshot` returns a captured reference or
`{ kind: "unavailable", reason: "unsupported_node" }` for a node the host does not observe.
Actual capture failures remain errors with sanitized diagnostics. A host that declines a node returns
the explicit unsupported result rather than throwing. Execution preserves the original
host object and its method receivers; classification is a separate per-run option.

### The run a host is asked about

Everything an attempt asks the host about its state carries the run and the invocation of a graph it
belongs to (`AutomationStudioHostRunScope`, `runtime/automation-host/run-scope.ts`): the action context,
the state capture, the state diff, the repeat observation, and both requests to find a target again.
`runId` is one execution's own, shared by every invocation nested in it and by no other execution,
so a host never has to tell two runs of one Flow apart by their attempts' ids, which are the same.
The attempts of one invocation follow one another.

When the run has ended Core calls `runEnded({ runId })`, once, as the root frame leaves
(`engine/automation/frames/host-run.ts`): finished, failed, stopped, parked on a question, or thrown.
A nested invocation ends with its root run. A resumed run is a new execution with its own id. After
the end Core asks the host nothing about that run: what a run left running behind it, such as a child
whose time ran out, is captured no more. Core captures host state only inside a run. A build that
explores observes through its model tools, which keep nothing here, and each test it makes of a Flow
is a run of its own. So a host may hold what it keeps for a run strongly, with no clock, no count and
no reliance on the collector, and let it all go at that call.

## Web boundary

Core owns matching interfaces and generic confidence policy. The web domain owns selector/XPath/tag/class/attribute comparisons, browser URL interpretation, DOM candidates and calibrated web weights. The extension executes browser actions and supplies live candidates; the domain provides web adapters and recording mappings. Core never imports downstream modules.

A registered domain matcher is used consistently for importer implementations, target resolvers and recording mappers. Output dispatch without a matcher preserves unresolved targeting for host resolution and reports `unresolved_no_matcher`; it does not select using partial neutral scores.

The fingerprint factory (`fluxiq/automation/fingerprinting`) is a neutral matcher. Callers needing web scoring register the web domain's matcher, which the downstream extension does. Serialized browser fields are opaque data in Core.

### Hooks on the implementation bundle

Web semantics reach Core only through hooks on the domain's implementation bundle (`AutomationStudioImporterImplementationBundle`, in `framework/automation-service/nodes/importer-sdk.ts`). The domain supplies each one when it registers its bundle with its native runtime (`runtime/native-nodes`). Core calls them and reads no browser field itself.

The native runtime holds the hooks per domain (`getTargetHooks`) and refuses a second, different hook for a domain before registering anything. So a hook must be a stable value, as a module constant is. No hook is a process-wide setting.

| Hook | What the domain says with it | With none |
| --- | --- | --- |
| `outputTargetPreparer` | Reads an output action's target and prepares it for dispatch. The contracts and the matcher call are in `runtime/output-dispatch`, published as `fluxiq/runtime/output-dispatch/preparation` | An element output refuses dispatch (`output.target_preparer_missing`) |
| `recordingEntryTargetPreparer` | Projects the target data of a recorded action entry as it is stored | The entry is stored as it came |
| `recordingTargetPolicy` | Checks the target data a recording carries | A recording is validated for structure only |
| `recordingCandidateParameterNormalizer` | Normalizes the parameters a mapper binding reads | Parameters pass through unread |
| `llmEvidenceSummary` | Reads the page text the model's step log records for a tool step. Handed to each loop as `stepLogPageText`, and never able to change what a model is sent | The step writes no `page.txt` |
| `recordedStepReader` | Says what a recorded entry means, for the build model's account of a recording: which entries are no step, the control's name, role and identifying words, and whether it holds a secret. Core keeps the order, the undoing, the bounds and two screens every reading passes through: `SENSITIVE`, a generic rule over the identifying words, and `cleanLabel`, which drops an address, an email or a long number | **Fails closed:** every step is withheld and only counted, and the model sees `steps: []` |
| `controlWordsReader` | Lists a control's own words from a node's parameters, for what a model is told about it, and says when those words are the value the step reads. Core collapses and screens them (`runtime/llm/model-facing/control-text.ts`) | **Fails closed:** a model is told no name for a control. A legacy step with a structured parameter is read as lasting rather than risk repeating it, and the explored-on-absorbed finding is not said, because it cannot be measured |
| `controlParameterKeys` | Names the parameters that name the control a step acts on, for a checked rerun of a done lasting act | **Fails closed:** every parameter counts as naming the control, so any new value is refused as another control |
| `activityControlReader` | Reads the control a step carries for the activity stream: its names in order of preference, and plain widget words for what it is | A card says its verb alone ("Clicking on the page"). Words for the chat only, never for a model |
| `stateElementKindReader` | Names a recorded state path the domain never declared, by the domain's own words. Asked before Core's neutral words | Core's neutral words decide. A kind only ranks a path, so nothing is screened less |

### How a hook reaches its reader

The evidence runtime binding separately supplies `validateActionContinuation`
for [ordered action batches](./automation-studio/action-batches.md). Core passes
the original host observations and a trusted project/Flow scope, and the host
validates source and remaining target identity. Missing authority refuses
continuation; no domain address or target shape is interpreted in Core.

Where the caller knows the domain, it asks `getTargetHooks` and passes the hook as an argument or a loop input: `recordedStepReader`, `stateElementKindReader` and `controlParameterKeys`, the last through the build's loops and the recovery ports.

`activityControlReader` and `controlWordsReader` are asked for far below anything that knows a domain: by the executor, a state route, a script check, a trial's feedback and a result's check. They travel in the async context, as the activity presentation does (`runtime/domain-readings`). A run, a build and a trial each enter their own domain's readings, and a host seam that works outside them (`automationStudioProjectSingleSubflowRebuild`) takes them as input.

- **Each unit of work holds exactly its own domain's.** Entering replaces what is in scope and never falls back to it, so work for a domain with none reads none, even when started from inside another's.
- **Two runs cannot see each other's.** `framework/automation-service/tests/domain-hooks/tests/activity-control-hook.test.ts` runs two services with different readers in flight at once.
- **The cost.** An entry that forgets to enter them gets the closed side silently, rather than an error. Add a new entry that runs a Flow or a script check to the list above.

### What Core still spells, and why

`scripts/structure-audit/rules/web-vocabulary.mjs` holds all of Core's non-test source to a browser's field names and notations, as names, as whole strings and inside regular expressions. A new reader fails the build. What may stay is listed under `domainReadingExceptions` in `scripts/structure-audit/config.mjs`, each with its terms and reason, and an entry that no longer holds its terms fails too, so the list can only shrink. The groups are:

- **Safety screens that only deny.** `runtime/llm/screening/locator-text.ts` screens address notation out of text on its way to a provider. It takes no hook, because it must apply whether or not a domain is bound, and it still spells web tokens in its patterns: a neutral pattern would change what a model is sent, and a shorter one would screen less. The recovery context's forbidden keys and the secret-name screens are the same kind.
- **Core's target scoring.** `runtime/target-matching/` scores `visibleText`, `accessibleName`, `testId` and `queryPath` by neutral default weights a domain may replace (t842).
- **Passive types and carried fields.** `flows/authoring/model/action-element-target.ts` and the `selector` a contract carries unread.
- **`StateElementKind`'s `selector`.** A published enum member a domain declares. Core ranks it and never decides a path is one.
- **A host's reported strategy.** `service/summaries/host-target-resolution.ts` admits a closed list into a run record. Moving it needs a design: its only caller is a pure conversion that also runs when a stored run is read back, with no domain in hand.
- **A person's account password.** Credentials, not a control's field.

`element` and `target` as parameter names are not on the audit's list: the rule's header records them as Core's own nouns. `engine/automation/target-reacquire/lineage.ts`, `runtime/adaptation/live-patch/failed-action.ts` and the authoring synonyms name those parameters and read no field inside them.

## Human model messages

The existing response `summary` is the model's short message for the person.
Decision, judge and repair prompts share that instruction without adding a
second response field or another model call. Structured verdicts and defects
remain authoritative and precede narration; recovering a verdict from a cut
reply never invents a complete message.

`fluxiq/ui` exposes `modelMessageText` for the shared presentation boundary.
It screens private token-shaped text and normalizes generated em dashes only
in model narration. User text and captured data are not rewritten. Runtime
activity applies its existing additional reason screen before publication.
Decision batches and both result judges publish each accepted whole message
once through the normal activity stream.

The shared chat displays that message once, with the existing title as a
fallback. Action cards, failure states, permissions and verdicts continue to
come from structured execution. Narration cannot mark an action successful or
restart its status clock. Actual retry, waiting and terminal states retain
priority. Loading, pauses and saved replay without model calls use deterministic
fallback wording. The punctuation audit has no remaining baseline allowance
for generated em dashes in its human-facing wording owners.

## Distribution

The packages are `fluxiq`, `@fluxiq/contracts` and `@fluxiq/ui-components`. Downstream consumers rebuild against the matching Core version before compiling against these subpaths.
