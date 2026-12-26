# Agent Instructions

## Runtime Instructions

Global shared policy loads from MeritPrompts for each runtime; this repository adds
project rules and wins where they conflict. Codex sessions read [CODEX.md](CODEX.md);
Claude Code sessions read [CLAUDE.md](CLAUDE.md); Gemini (Antigravity) sessions read
[GEMINI.md](GEMINI.md). Install the global rules for the runtime in use before
starting a session.

Codex model ceiling: GPT-6.1 Sol at Max effort. Never use Astra for any
role, fallback or review. Follow the shared Codex routing guide for worker
models and escalation.

Gemini (Antigravity) ceilings: do not use Orchestrator mode; the Gemini track uses
Gemini 4 Neon (High) as ceiling (High/Medium/Low by tier), and the Antigravity
Claude track uses Claude Opus 5.5 (`xhigh`) for supervisors and Opus 5.5 (`high`)
for heavy workers, never Fable. Follow the shared Gemini guide for routing and
escalation.

## Agent Roles

**Senior supervisor agent** — the agent the user prompts directly. It owns
coordination, delegation, integration, verification, and the final result. It
declares the workflow mode, maintains working documents, and is the only role
that commits or pushes.

**Worker** — any agent invoked by another agent rather than by the user. A
worker executes one bounded brief, writes back to its own report file, and
reports what it did and did not verify. Workers never declare a mode, never
edit a shared document, and never commit or push.

A worker's completion report is a claim, not verification. The supervisor
confirms the result itself before treating it as done.

## Start Here

What you read depends on your role. Context is a budget; do not spend it on
documents your task will not use.

**Senior supervisor agent.** Read this file. Before touching work already in
progress, read the [working document index](docs/working/README.md), then the
`Current State` section of the relevant document. Read
[code structure](docs/architecture/code-structure.md) before creating,
moving, or splitting source files.

**Worker.** Read your brief, the files it names, and the `Current State` of
the working document it points to. Read nothing else unless your brief says
to. If the brief is not enough to do the work correctly, say so instead of
reading broadly. A worker sent from the downstream FluxIQ Web Extension
repository must also read [Repository Boundary](#repository-boundary).

**Both roles.** Repository Boundary, Code Structure, Documentation
Maintenance, and Validation below are binding whether or not you read the
background documents.

Re-read background documents only when the task changes scope or the user
asks for their current guidance.

## Working Documents Are Agent Memory

Agent context does not survive a session, and workers share no context with
each other or with the supervisor. Documents under `docs/working/` are the
only channel through which one agent's knowledge reaches the next.

- Record findings, decisions, and validation results as the work happens, not
  as an end-of-task summary.
- Brief every worker in writing before dispatch; each writes back to its own
  report file. Partition briefs by file, never by topic. If two briefs need
  the same file, the work is serial.
- Commit working document updates with the work that changed them.

The [agent working document protocol](docs/working/agent-working-doc-protocol.md)
defines layout, status vocabulary, ledger format, compaction, brief format,
and cross-repository pairing. Read it when creating or restructuring a working
document, not for routine updates. Its normative sections are mirrored
verbatim in the downstream repository; change both in the same work unit.

## Workflow Modes

The supervisor classifies each user prompt into one mode below and states it
in the first user-facing response as `Mode: <mode name>`. If more than one
applies, list them in execution order. Do not repeat the label in later
updates for the same prompt; announce a transition once when it happens.
Workers do not declare modes.

Follow the user's intent; the newest instruction takes precedence. If the
intended mode is genuinely unclear, ask before substantive work. Minimal
inspection to explain the ambiguity is allowed; silently choosing a broad
planning or implementation mode that could conflict with the user's intent
is not.

### 1. Plan And Write Working Doc

For investigation, audit, design, scoping, or planning before implementation.

Inspect the relevant implementation and documentation first. Create or update
a document under `docs/working/` recording findings, decisions, dependencies,
risks, validation requirements, and implementation phases and steps, concrete
enough that another agent can execute it without rediscovering the intended
architecture. Do not begin broad implementation unless the user also asks for
it; small probes needed to make the plan accurate are allowed.

### 2. Execute Plan With Workers

For implementing an existing plan, completing its phases, or when the user
asks for subagents.

- Read the current working document before assigning work.
- Divide independent phases among workers where parallel work is safe,
  partitioning by file.
- The supervisor owns coordination, integration, conflict resolution, review,
  validation, and the final result.
- Update the working document as each step is assigned, completed, validated,
  blocked, or revised, and record the results of checks run.
- Continue through every requested phase unless the user pauses the work or a
  genuine blocker requires user input.

### 3. Editing, Iteration, And Bug Fixes

For focused implementation, UI refinements, regressions, debugging, test
failures, and incremental changes that do not require executing a full plan.

Reproduce or inspect current behaviour before changing code whenever feasible.
Trace bugs to their cause instead of patching symptoms. Keep edits scoped,
preserve established architecture, and add or update tests in proportion to
risk. Validate the affected behaviour directly, including live browser testing
when the user requests it and the panel is available. Update authored
documentation when the change is substantial; a new working document is not
required for every focused edit.

### 4. Testing And Live Validation

For testing existing behaviour, verifying completed work, reproducing a
problem live, operating the web panel for a testing session, or making the
application available for interactive testing.

- Establish the expected behaviour, then choose the narrowest useful
  combination of automated, integration, browser, performance, and manual
  tests.
- Inspect actual results. Do not report success from compilation alone or
  from a worker's report.
- For browser behaviour, test live when the tooling and environment allow.
- Preserve user data. Avoid destructive fixture resets unless the user has
  requested or approved them; prefer isolated test data and clean up
  artifacts created solely by automated tests when safe.
- Record exact failures, reproduction steps, environment details, and
  measured results. Distinguish verified behaviour from assumptions.
- This mode does not authorize broad product changes. If testing exposes a
  defect the user wants fixed, move to mode 3, then return here to verify.

If a prompt spans modes, begin with the earliest necessary one and announce
each transition.

### Delegation

Delegate to a worker when the task needs more than about five files read
whose content the supervisor will not need afterwards, when a run-fix-rerun
loop is expected, when edits are bulk and partitionable by file, or when
independent pieces touch no common file. Keep with the supervisor one- or
two-file edits it already understands, verification of worker claims,
integration, conflict resolution, and anything that needs the user's
conversation context. Dispatch has fixed overhead and a worker's claim still
needs verifying, so reads are the cost: route discovery through a worker or
`Explore` and read the conclusion. Briefs follow the protocol format, at most
40 lines; the worker's final message follows the protocol's return contract.

## Repository Boundary

FluxIQ is a public, domain-neutral framework. Do not add domain-specific
automation code, private project data, generated private policies,
recordings, or downstream domain assets. Global framework programs live under
`packages/fluxiq/src/programs/`; domain-specific programs live in importing
repositories under their configured domain program root. Framework code never
imports a downstream domain. The internal area ownership table is in the
[architecture README](docs/architecture/README.md); public package boundaries
are in [package boundaries](docs/architecture/package-boundaries.md).

**Automation Studio is a controller of Core (user, 2026-11-02).** The user's words:
"move logic of runtime and most other stuff out of the programs/automation-studio
where it didnt belong, make programs/automation-studio just a controller of core".
It holds endpoint registration with thin handlers, view state, metadata and its
entry, and nothing else: execution, authoring, verification, persistence and
orchestration belong to framework areas, even while Studio is their only client. The
audit enforces it (`program-controllers`, and `importBoundaries` for every framework
area). Public entries follow: `fluxiq/automation` is the automation runtime and
`fluxiq/automation-studio` only the controller. `fluxiq/automation-studio/dsl` keeps its
name because saved Flow source contains that exact import.

**Core automates any environment, and knows nothing of the web (user, 2026-11-30):** "we
need to completely remove ALL mentions of web related stuff from core. Remember this will
be used on many platforms such as mobile, pc, and other custom clients" and "Core should
really be able to autoamte ANY environment! Given simply the input environment data (eg.
the web page text we currently feed in + instructions), available output actions, results
from actions, and input->output mappings for the recording". So Core's automation engine,
contracts, model guidance, wording, fixtures and FluxNode spec name no page, site, address,
tab, browser, DOM, selector, click or scroll: an environment domain supplies them through
ports. The user confirmed the scope the same day: "when i said any mention of web i meant
in the logical core parts obviously not the control panel", so Core's own panel and HTTP
API stay. An environment plugs in through one `defineEnvironment` (user: "100% implement
the define environment shape").

**Clients handle inputs and outputs; Core automates what they present (user,
2026-12-02):** "the point is that devs/official client handle tthe inputs and outputs (via
client) and we handle that automation in core with what is presented" "via a standardized
data structure (environment nodes for instance)". Said when removing a planned screenshot
phase: "i never asked for screenshot based detection". So a client, a developer's or our
own, turns what its environment shows into environment nodes and carries out the actions
Core chooses; Core automates only over that structure and perceives nothing itself.
Lead's reading, not the user's words: no screenshot, pixel or coordinate handling is
planned in Core unless the user asks for it.

**No backward compatibility (user, 2026-12-02):** "no backwards compatability", approving
the lead's list of plan items the MVP does not need. Build no converter for saved Flows or
recordings, no alias for an old environment variable, route, record kind or name, and no
reader kept only for old data. When a shape changes, change its callers and its data in the
same unit; saved test Flows re-explore once. Lead's reading, not the user's words: this
holds until the user says there are outside users to protect.

**Environment nodes are identified by Core, from attributes the client sends (user,
2026-11-30):** "a GENERALIZED point scoring system for environmental nodes (elements, data
pieces, etc), where the client inputs the attributes (such as text, xpath, or whatever
else) and the core generates a hash id for that element. That way each client doesnt need
to have its own logic for that ... clients will need to be able to define all of the
weights for each attribute type, and the model should ONLY see an id next to each
environmental node. Also i want to standardize this language of node rather than element."
And: "the point scoring matching algo is in core BUT the client is repsonsible for defining
envrionmentnodes and the llm DOES NOT see the raw data, but rather just IDs & available
actions to interact with envrionment nodes"; "when defining the environment, the CLIENT
should determinie which envrionmentnode attributes a model sees. For instance web client
would want visibleText visible to LLM." So an environment declares each attribute's
matching weight and whether the model sees it (`showToModel` defaults to `true`, user 2026-12-05; set `showToModel: false` to hide internal/matching-only attributes); Core never shows undeclared or secret attributes.
Plan: downstream `docs/working/environment-definition-plan.md`; the web move list is the
phase 0 audit in downstream `docs/working/full-page-model-input-plan.md`; enforced by the
`web-vocabulary` rule ratcheting to zero.

**HARD RULE: FluxNodes are the only way to use FluxIQ Core (user, 2026-11-30):** "FLUXNODES
ARE THE ONLY WAY TO USE FLUXIQ CORE PERIOD. Clients simply wrap that, there is NO
alternative pathway." And: "All clients share the same unified sdk core system which is
fluxnodes. Doestn matter what type of client." The chat widget "should be a WRAPPER for
fluxnodes that also has all the UI components for chat in ts so other clients can use that
same ui componenets package wrapper thing." Earlier the same day: "the state based engine
for automated iteration of flow building and testing works with fluxnodes in the exact same
way on web as any otehr client right?" and "in fact the web client should just be using
fluxnodes in general right?" So every client (the extension, an SDK program, a FluxNode
host, the Lab, any future client) builds, runs, tests and repairs automation only by
running FluxNodes; `@fluxiq/ui-components`'s chat is a wrapper over FluxNode runs; building,
testing, offline simulation, saving and replay behave the same for every client and
environment. No second entry into the build or run engine may exist or be added, and a
structure-audit rule that lets only the FluxNode service call that entry enforces it.
Lead's reading, not the user's words: the panel's configuration, keys and project
management (user, 2026-11-27) are not a way to automate and stay panel APIs; anything in
the panel that builds or runs a Flow goes through FluxNode runs. And (user, the same day):
"regardless of what client is connecting to (local or hosted server or cloud server), the
client uses the fluxnode sdk which should take in params for connecting to any type of
server". So `@fluxiq/sdk` is the one client library: its connection settings reach a local,
hosted, self-hosted or cloud server with the matching credential, in a browser as well as
in Node, and no client hand-writes its own connection to Core. Plan: downstream
`docs/working/fluxnode-only-plan.md`.

**One live exploration, then the offline engine, fed by every run (user):** "since we're
switching to a one-time exploration (MUST RESULT IN DESIRED FINAL RESULT), we use internal
state engine simulation to improve & test flow with EXACTLY same inputs as real exploration
calls recorded" (2026-11-03). And (2026-11-30): "ANY further exploration runs/repair runs
should be added to the recordings for that flow, and used in the offline engine to improve
that flow now or in the future. The offline engine should be able to run the flow in the
offline engine with every previous state recording, see results, fix problems seen in
offline engine, and try agian till it works or something else stops model." So Core keeps
every recording of a Flow's exploration and repair runs with that Flow; its state engine
runs the Flow against all of them with exactly the recorded inputs, with no live actions
and no model calls of its own; the model, which can call it as a tool, fixes what fails and
runs again until every recording passes or the purse, the person or loop detection stops
it; the same for every client and environment. A recording the model marks as replaced by a
newer one of the same place (a redesign; the marking is the lead's reading) is deleted
(user, 2026-11-30: "replaced recordings should be deleted"), with the reason noted on the
Flow.

**HARD RULE: the offline engine is never left out (user, 2026-11-30):** "I want to be
extremely clear that there is no situation where the offline engine should be silently
excluded from fluxnodes. Since fluxnodes are the ONLY way to utilize fluxiq from now on
regardless of client, every single test run will use that offline engine unless its just
running a already created flow successfully with no required repairs/exploration." And:
"a run shouldnt fail just because agent couldnt use the offline engine, unless it should
have been able to of course, like if it just did exploration, tries offline engine runs, and
cant then that IS a failure. Also users SHOULD be able to turn off both exploration/repair
recordings & the offline engine if they want, but its ON by default, and ALL test runs that
we do live will use it". So recordings and the offline engine are on by default for every
FluxNode run on every client and environment; a person may turn either off (a panel setting,
which a FluxNode's own options may also set). While on, every run that explores or repairs
runs its Flow through the engine; only a saved Flow that runs to its end successfully with
nothing to repair skips it; and if the run has its recordings and the engine still cannot
run them, the run fails with the cause. While off, or with nothing to run it on, the run
carries on and says so plainly in its events and result: never silently, never a failure.
No environment variable, authoring mode or code path turns it off, only that setting. Every
live test run keeps it on (the Lab refuses a live run with it off), and a test proves every
build and repair route goes through it.

**Any setting can be overridden; self-hosters set global values in a file** (user,
2026-11-30): "clients/individual fluxnodes should be able to override any config setting"
and "people who self-host their panel should be able to change all config values via a
file", "global values that is". So every setting is declared once in Core and resolves
through one order, lowest first: Core's default, the self-hoster's config file (global
values), the panel (workspace, then project; the panel owns configuration, user
2026-11-27), the client, the FluxNode, the single run. Each run records the value it used
and where it came from. Overrides change behaviour, never permissions: sign-in, IAM, tenant
isolation, which keys and servers exist and the dangerous-act question are set only by
Core's default, the self-hoster's file and the panel, never by a client, FluxNode or run
(the lead's recommendation, approved by the user 2026-12-03: "for points 1 and 2 do your
recommended"). Approved the same way, as the one exception to the panel owning keys and
clients: a local engine's own command line may add a model key and approve a client, so a
developer running only `fluxiq dev` needs no panel. Local only, never a hosted server. Plan:
downstream `docs/working/fluxnode-only-plan.md`, phase E.

**The chat UI has one home (user, 2026-11-02):** "its own package so otehr clients can
use it and we can update that chat UI centrally". Chat rendering, stream models and
styles change in `packages/ui-components`, never in a client; a client supplies its
transport and host bindings through the package's ports.

**Fix the root cause, never cap the symptom (user, 2026-11-10):** "we should NEVER attempt
to fix these problems by simply capping the symptoms. Instead we should come up with ways
to fix the root cause, always". Lowering a timeout or a fixed wait, capping retries,
calls, rounds or budget, suppressing a repeat, hiding an error, or special-casing one
task, site or input is not a fix: trace why it happens and change that. If the cause is
not yet fixable, report it plainly instead of shipping a cap.

## Code Structure

**Authenticated clients are usable by default (user, 2026-11-14).** Once a
client is authenticated/approved, do not put it behind a default key or
connection lock, first-unlock ticket, or second password/PIN ceremony.
Implement this in backend access and clients together, including reconnects;
hiding a locked UI is not a fix. Retain tenant/IAM isolation and actual
credential revocation. Missing provider-key configuration is a configuration
issue, not a locked authenticated connection. This supersedes earlier
locked-by-default recommendations in hosted-platform and custody plans.

Full methodology: [code structure](docs/architecture/code-structure.md).
The binding rules:

- **Placement is a procedure.** Every source file's path is
  ownership / layer / feature / kind, decided in that order. Do not place a
  file where it is convenient.
- **A shared filename prefix is a directory.** Three or more files sharing a
  `noun-` prefix become `noun/` with the prefix stripped.
- **One exported thing per file**, named for that thing. No `utils`,
  `helpers`, `misc`, or `common`.
- **Every directory has an `index.ts` barrel**; imports target the directory.
  Reorganizing inside a layer must leave the layer's `index.ts` exports
  unchanged.
- **Tests live in a `tests/` subfolder of the directory that owns their
  subject.** `a/b.ts` is covered by `a/tests/b.test.ts`. Never loose beside
  source; never in a separate mirrored tree. Test support that ships —
  exported publicly or imported by non-test code — is source and stays in
  `src/<area>/testing/`.
- **A test that opens a real SQLite database is marked.** Its leading comment
  block holds the line `// @fluxiq-test-group real-sql`, so `pnpm test` runs it
  in `packages/fluxiq`'s low-concurrency real-SQL group after every other file;
  a setup file fails an unmarked file that opens one. Never raise a timeout
  instead. See [Test groups](docs/architecture/code-structure.md#test-groups).
- **Never extract-and-drop.** Code pulled out of a large file goes where the
  placement procedure puts it, not beside the file it came from.

**Enforcement.** `scripts/structure-audit.mjs` runs first in `pnpm check`
and fails the build. It checks every rule above that a machine can check:
file length (800 lines), directory size (25 source files), class size (40
methods), exported values per file (one class, one component, at most 15
values), test placement (a test file must sit directly in a `tests/` or
`e2e/` directory), path depth (8 segments), banned names, shared-prefix
groups of three or more files, imports that reach past a directory's barrel,
imports that cross a declared boundary, and the working-document header,
`Current State`, size, and index rules. Beyond placement it also holds
`contract-spread`: in a path configured as building values for an external
wire contract, no property may arrive through a spread, because TypeScript
runs no excess-property check on one and a renamed contract field then leaves
the wire with every gate green. The configured paths are
`contractSpreadPaths` in `scripts/structure-audit/config.mjs` — empty here,
populated in the downstream web-extension repository. Existing violations are
frozen per rule in `.structure-baseline.json`; an entry may shrink but never
grow, and a new violation fails outright. Run `pnpm structure:baseline` after removing
one, and `pnpm structure:check --rule <id>` to run a single rule (`--list`
names them). What the audit cannot check — placement judgement,
extract-and-drop, whether a split was the right cut — remains a review
obligation. When a file nears a limit, diagnose why it grew before cutting;
the methodology lists the cut for each cause.

## Documentation Maintenance

After a substantial change, update authored documentation in the same work
unit unless the user says not to. Substantial means: global program behaviour
or UI; framework setup or folder layout; persistence, database, or migration;
authentication, authorization, or privileged actions; input/output contracts;
generated-documentation behaviour; Automation Studio architecture or model.

When the user asks for documentation, it is required work, not a follow-up.
Current-state design lives in `docs/architecture/`; task plans live in
`docs/working/`. Generated docs under `docs/generated/` are inventory, not a
substitute for authored intent.

**Docs and READMEs assume any client (user, 2026-12-02):** "THE WEB CLIENT IS ITS OWN
CLIENT!"; "Fluxiq should assume any client can be used. So dont use terminology related
to web please. You can use examples but thats it."; "The docs need to be easy to
understand, especially the readme!" Core's README and `docs/fluxnodes/` never mention the
web extension and use no web terms outside an example. Every name in a code example is
introduced before the example that uses it (the user on `runtime`: "just an arbitrary
string, and its not clear where that even comes from till you scroll down"). The README's running example is a very
simple website with its own small client (user, 2026-12-03: "Nobody knows what a kiosk
really means in this context ... rewrite the kiosk example to seomthing more relatable. EG
a very simple website"); it is an example, never FluxIQ's web extension.

## Build Trials And Site Resets

**Reset as rarely as possible; judge the change, not the absolute state** (user,
2026-10-27, superseding the 2026-10-12 rule that reset before every trial): a build's
trial or judged run is judged against the site's state recorded just before it (from
exploration and earlier runs) and the change the task asks for. A cart that held 9 of
an item and holds 10 after a trial of "add 1" passed, with no reset. A reset happens
only where the before-state cannot make a trial meaningful (a trial that would start
already in the asked-for end state, or a toggle the next run would flip back), and it
undoes exactly the build's own lasting acts, never what existed before the build began.

**A stale target is found again from the step that found it** (user, 2026-10-28):
targets change easily, so a step whose target came from an earlier step (a read
list's row, a search result, a looked-up control) remembers that source step; after
its second failed retry the run re-runs the source step internally, finds the same
item again by its identity (never its old position or handle), and spends the
remaining retries on the fresh target. An item truly gone is reported as gone. It
holds on every path retries do (exploration, build trials, playback) and never
repeats a lasting act whose earlier attempt may have landed. Core owns the generic
mechanism (source-step lineage, re-run, rebinding, accounting); the web domain owns
how a web target is matched again.

**Build the whole Flow first; test it whole only when it should work** (user,
2026-09-30 and 2026-10-02, reaffirmed 2026-10-29 after watching a build re-test its
whole part after every one-step change): a build explores the live page and authors
the draft in real time, and its first run from the start is the test it asks for
once it believes the Flow works. When that test fails, the repair works live on the
failing step from the page the test left, and checks its fix by running from that
step on, never by re-running every earlier step. The Flow runs from its start again,
judged, only when the repair believes the whole Flow now works; a finished Flow still
needs one judged whole run on the Flow as it finally stands. Core enforces this in
the build loop, not only in the model's instructions.

## Validation

**Preview limits never limit captured data** (user, 2026-11-28): "this should ONLY apply to what hte model sees. The flows
that read list for instance should ALWAYS be capturing 100% of this data no matter what. At runtime, epxloration,
whatever." Model-input projection must never change full source reads, fields, stored datasets or replay coverage.
Incomplete source coverage must be explicit. The user wants token-based triggering before lists are collapsed,
not unconditional fixed-record previews; estimate-based counts must be named as estimates. The model should be
encouraged to author Flows against complete datasets without seeing every record, test the whole Flow when it
should work, then inspect processed output and repair against the task. Domain capture semantics stay downstream.

**Full suites run at most twice a day (user, 2026-10-01; reaffirmed
2026-10-31).** This applies to `pnpm check`, `pnpm test`, `pnpm build`
and Core's whole vitest run, including paired downstream sweeps. Do not run
a full suite before every merge or after each fix. **Typechecks and builds
cover only changed code (user, 2026-11-19: "max 2 typechecks per day, and
extremely targeted ones the rest of the time"; 2026-12-04: "MAKE THEM SMALLER
OT ONLY ENCOMPASS CHANGED CODE").** Validate a change with a typecheck of only
the files it changed (`node scripts/typecheck-changed.mjs`, which reads the
files they import for their types and checks only the changed ones), the tests
beside the changed code and the folders that consume it, and the structure
audit. Never typecheck or build a whole package for one change; build a
library only when a run cannot start without it, through the build cache. Fix
sweep failures forward with those narrow checks.
Record each full attempt and its result in the working document. A failed
attempt still uses a slot; cached results do not authorise another sweep.
`pnpm task finish` runs the contract tests and then the narrow check: the
structure audit and `scripts/typecheck-changed.mjs` over the task's changes.
`--full-check` runs Core's whole `pnpm check` instead, for the sweep only. Promotion to `main`
still requires a complete passing sweep on the commit being promoted.
For paired worktrees created by the downstream task tool, use its
`start --worktree --skip-workspace-build` option for narrow work; otherwise
that setup command launches a full downstream build. Core library preparation
and currency checks still run. This flag belongs to the downstream tool.

**Live model provider (user, 2026-10-30; updated 2026-12-05).** FluxIQ live
model-backed tests use Anthropic Claude — **Haiku only** (user, 2026-12-05:
"to be clear about testing, only use haiku from now on. You can experiment with
thought lvls"), with the downstream Lab reading `CLAUDE_API_KEY` from its
repository's `.env.local` or explicitly supplied environment. Do not run live
tests on Sonnet or Opus; experimenting with thinking/effort levels on Haiku is
allowed. Never expose or commit the value, or silently fall back to DeepSeek.
Preserve scenarios and acceptance checks, and record the exact model, thinking
level, verdict, calls, billed cost and runtime for comparison. **Audit what the
model saw on every live run (user, 2026-12-05):** "when live testing its VERY
important taht you audit exactly what the model would have seen when trying to
complete a task so we can figure out any holes in the harness that make it hard
for model to perform well". After every live run, inspect the exact requests,
prompts, offered tools, views, and error/result payloads the model actually
received at each decision so harness, framing, or missing-context holes are
surfaced and fixed at the root. Provider-free tests remain provider-free; existing
supervision and paid-launch requirements still apply.
**$0.25 per task (user, 2026-12-04):** "THE NEW LIMIT IS $0.25 per task", and
"caching and all this other stuff needs to work as part of fluxiq CORE. The user
shouldnt have to worry about any of this." A live task gets $0.25 in all; one that
cannot finish within it is a defect to fix at its cause (cost per decision,
prompt caching, wasted calls), never a reason to raise the limit. Caching and the
purse's accounting are Core's own, with nothing for a client or person to set.

Before the final response for a code change, run the relevant narrow checks
and read their output. These full commands are for the scheduled sweeps
within the daily limit:

```bash
pnpm check     # structure audit, then per-package type checks
pnpm test      # every package's tests; one failing package does not stop the rest
pnpm build
```

Use `pnpm structure:check` to run the audit alone.
Builds, type checks and the audit are cached by content fingerprint; see
[Build And Check Cache](docs/operations/quality-and-security.md#build-and-check-cache)
for how to force a rebuild (`FLUXIQ_BUILD_FORCE=1`) or switch the store off.

Do not start the web panel unless the user has explicitly authorized panel
management for the session. When authorized, manage it and keep any server
the user's live test needs running, giving its local URL and relevant state
without exposing unrelated secrets. Otherwise tell the user to run
`pnpm --filter @fluxiq/web dev` themselves.

## Branches And Worktrees

Isolation is per unit of work, never per agent. A branch bounds a change, not
a worker: workers are ephemeral, several may serve one brief, and a
re-dispatched worker is still the same unit of work. Workers never commit, so
agent identity travels in commit trailers rather than in a branch name.

MeritPrompts's automatic git management applies here only as this file allows:
branches go through `pnpm task`, never MeritPrompts's `branch.mjs`, and `main`
moves only as Committing And Pushing says.

The supervisor picks the tier when it writes the brief:

- **Direct on `dev`** for supervisor edits of at most two files it already
  understands — documentation, a ledger entry, config, a one-line fix. No
  ceremony, and this stays the common case.
- **A task branch** for any unit of work that has a brief. `pnpm task start
  <slug>` branches `task/t<NNN>-<slug>` off `dev`; `pnpm task finish <id>`
  integrates `dev`, merges back `--no-ff`, and deletes the branch.
  Before merging, finish always runs the contract tests listed in
  `scripts/task/contract/list.mjs` (the central prompt pins and budgets) and
  refuses the merge if one fails, even with `--skip-checks`.
  `pnpm task abandon <id>` discards one; `pnpm task list` shows what is open.
- **A task branch plus its own worktree** when another agent is running
  repository-wide validation concurrently, when the work is experimental and
  may be thrown away, or for a long build run. The trigger is validation, not
  editing: concurrent workers editing disjoint files in one checkout are safe,
  but a validation run that reads a tree someone else is editing reports false
  failures and invites a worker to "fix" a file another worker is still
  writing.

Core's `pnpm task` is branch-only. It does not provision worktrees, and there
is no `--worktree` flag here to look for. A Core worktree is created by the
downstream FluxIQ Web Extension repository's tooling, because that
repository's `domain/package.json` links Core as a filesystem sibling and the
layout is therefore downstream's to decide.

Commits on a task branch carry `Task: t<NNN>`, and `Worker: <agent-label>`
where a worker produced the change. A task merges `--no-ff` with the subject
`Merge task t<NNN>: <title>`, so first-parent history reads as a list of tasks
and `git revert -m 1 <merge>` undoes one cleanly. Commits are never squashed:
they are the step-by-step record, and the merge commit is the boundary.

A task id is never reused. `pnpm task start` records each id it allocates as
a local ref, `refs/fluxiq/task-ids/t<NNN>`, at the commit the task started
from, and counts those refs, `Task: t<NNN>` trailers on any local branch, open
task branches and merge subjects as spent. Abandon never deletes the ref, so an
abandoned task's number stays spent. A Core-paired task started downstream
writes the same ref here. Downstream repositories import these task rules
(`scripts/task/`: id allocation, refs, branch naming, the git runner) and the
build-cache engine (`scripts/build-cache/`) from Core rather than copying them,
so change them here, keep their exports and the `pnpm task` command line
stable, and expect downstream trees to rebuild once when the engine changes.

Merge `dev` into the task branch and re-run the narrowest relevant checks
before merging back. That is what catches two tasks that changed different
files and still produced an incompatible system, which git cannot detect.

A task spanning this repository and the downstream FluxIQ Web Extension
repository uses one id on both sides. The id is allocated downstream and
passed here as `pnpm task start <slug> --id t<NNN>`, so the two branches,
their trailers, and their merge subjects name the same task. Both `dev`
branches are pushed in the same work unit, as
[Committing And Pushing](#committing-and-pushing) already requires.

## Committing And Pushing

Only the supervisor commits or pushes.

Push `dev` without being asked when all of the following hold:

1. The work is a complete, coherent unit, not a partial refactor or an
   experiment left mid-flight.
2. The relevant checks were run and observed to pass. Compilation alone, or a
   worker's report, does not qualify.
3. Nothing known to be broken is included.

When a change spans this repository and the downstream FluxIQ Web Extension
repository, push both `dev` branches in the same work unit and say so. A
framework change that downstream code depends on must not sit unpushed while
the downstream change ships.

Otherwise commit locally and say what is holding the push. Always state what
was pushed and what was not.

**Promote `dev` to `main` without being asked** (user, 2026-10-27: "automatically
manage pushing to main"). The supervisor fast-forwards `main` to a `dev` commit
and pushes it once a full sweep on that commit (`pnpm check`, `pnpm test`,
`pnpm build`, and the whole vitest run) passed and nothing known to be broken is
on it. Paired work promotes both repositories in the same unit. Promotion is a
fast-forward only (`git push origin <dev-commit>:main`); if `main` has diverged
from `dev`, stop and ask. Never promote through MeritPrompts's
`branch.mjs promote`, which also publishes packages.

Require explicit user approval every time for: opening a pull request into
`main`; any force-push; any history rewrite, including
`filter-repo`, interactive rebase, and amending pushed commits; deleting
remote branches or tags.

Never commit secrets, private project data, recordings, or generated runtime
state. Never use `--no-verify`.

## Standing User Engineering Principles (Connections & Iteration)

**Iterate fast and run multiple tasks in parallel wherever possible** (user, 2026-12-26): "make sure to keep iterating fast please. Do multiple tasks at once wherever possible. Put this into agents.md as well please". Supervisors must fan out disjoint work across parallel workers, batch independent reads/edits/builds, and use fast targeted or offline replay checks between full sweeps rather than serializing independent work.

**Majority symbolic execution; use LLMs sparsely to teach permanent symbolic rules** (user, 2026-12-26): "lets go for the majority symbolic, ocassionally use LLM to TEACH the model how to do it in the future. this is a very important concept that I'd generally like to keep". Symbolic reasoning handles the default path with zero LLM calls; opt-in LLM escalations (`teacherOnGap` / goal translation) exist to resolve genuine knowledge gaps and distill verified transitions into permanent L2.5/L3 symbolic rules so repeat runs stay zero-LLM.

**Do not touch the CAPTCHA detection system without explicit human approval** (user, 2026-12-26): "one instruction, do not touch the captcha detection system at all without human approval. This is now a rule". Agents and workers must never modify, refactor, relax, tighten, or add timers/workarounds to any CAPTCHA or bot-challenge detection logic without explicit prior approval from the user. Include this rule in worker briefs whenever relevant.
