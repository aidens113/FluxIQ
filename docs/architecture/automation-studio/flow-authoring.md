# Flow Authoring: Written Steps, Bindings And The Build's Test

How a build turns what it explored into a general Flow: steps that are run or
written, values bound to a Flow input or to the row a loop is on, and the test
that runs a loop once per row before the build may finish. Current-state
design (t252, 2026-10-03), verified against source. Paths are relative to
`packages/fluxiq/src/`. The wider build loop -- exploration, the draft's
amendments, the dry-run gate, `core.run_flow`, the judged whole run -- is in
the [LLM Flow Bootstrap Contract](llm-flow-bootstrap.md#evidence-guided-generation);
this page covers what t252 added to it.

**Why (user, 2026-10-02).** Every step used to be the exact call the build had
run, so the model believed it had to do the Flow's work itself to author it:
repetitive work became a sequence of calls, a value the person gave was typed
in as a constant, and a loop's act was done to a real item while building. In
live run `run-murwcaj0-40e56557` the build accepted a friend request its own
listing had excluded, and the test, which sent that one press again, never ran
the loop the stored Flow held. The model may still explore any node
configuration live; it may also write the Flow it has learned, with loops and
parameters, without going through every iteration.

## Relative dates use the execution's reference time

Each execution captures a fixed epoch-millisecond `referenceNow`, separate
from the advancing `now()` clock used for retries, deadlines and durations.
The ordinary runtime and candidate/subflow trials use their persisted session
start. Native nodes receive it as `context.host.referenceNow`; effect dispatch
and generic runtime execution contexts carry the same optional field.

Child calls, parked resumes and repairs within the same execution retain the
reference. A fresh execution receives a fresh reference. A build replay keeps
its reference with its cached observations, so rejudging the same evidence
does not move relative-date bounds to the judge call's day. Result processing,
date-order checks and judge agreement readers use the same reference.

Legacy callers without reference metadata retain their existing fallback.
Explicit low-level numeric `now` overrides remain supported. A client should
forward execution metadata into its date-aware reads rather than ask the model
to author a timestamp. The web domain uses its existing `extractList.now`
parameter for this transport; no new browser command shape is required.
Custom graph hosts that own dataset persistence separately must pass a custom
reference to the store's existing `processRunDatasets(runId, { now })` override.
Canonical runtime and trial sessions already share their persisted start.

## The Draft

### Required task and optional recording evidence

Explicit written task instructions define every automation. Core requires an
active nonempty Flow-owned task before authoring, activation, saved execution or
resume. Inherited policy alone, a model suggestion, recording title, description
or inferred trace goal cannot substitute for that task. Existing legitimate
written Flow instructions remain compatible without a new provenance marker.

The task may link finalized recordings from its project. Each needs an explicit
description of what it demonstrates. Their evidence remains supplementary and
untrusted: extra demonstrated acts or retries do not expand the task and are not
automatically compiled into the executable graph. Direct recording/policy
proposal approval into runnable automations is retired. Empty drafts and old
recordings remain editable; old automations missing tasks need actual written
instructions before their next run. Adding them preserves the graph and does not
retroactively verify it against the task. Deterministic reuse with a valid task
requires no new model call solely to satisfy this requirement.

### Unchanged Saved Candidates During Repair

A repair seed retains a saved node's explicit consequence declaration, including
`[]`, and the first start token actually captured by its ordinary execution.
Missing declarations or starts remain missing. A separate private scheduled
candidate represents the unchanged configuration awaiting a fresh whole test;
it is neither `ranWith` nor evidence of an earlier performed action.

Module-private correspondence binds the candidate to its original step object
and configuration. Only the loop's trusted initial seed copy transfers that
correspondence. Copied, edited or stale configurations cannot borrow it. The
full-test gate and replay walker also require the registered node's fixed output
mapping. Fresh replay still uses ordinary reset, binding resolution, output
schema and permission checks. Lasting candidates use the existing verification
mode without repeating their mutation or inventing prior execution proof.

The actual public-service/native/domain-adapter repair fixture independently
verified fresh reset, unchanged saved opener, repaired bound value and acceptance
in that order. Core eligibility/refusal owners cover missing provenance, copied
or edited candidates, unmapped outputs, unresolved binding and lasting verify.
These scripted fixtures do not prove live browser behavior or provider-free
saved reuse. Candidate scheduling remains private to `runtime/flow-authoring/draft/`;
ordinary recorded/written steps retain their existing contracts.

Authored guidance also distinguishes preparation from the parent act: claim an
advertised child choice for its setting, or retain necessary preparation without
an act claim when no child is listed. It does not invent a child ID or remap
claims; the whole original requirement remains in the checklist.

A claim on preparation does not count as the act. When the control of the step
claimed for an act does not name it (the advisory doubt of
`runtime/flow-authoring/bootstrap/instructed-acts/claim-doubt.ts`) and a later step claimed for one of that act's
own choices acted at a different place, the step only opened the page of those
choices: the checklist shows the act `todo: step_only_opens_its_choices` on that
step, and the next step claimed for the act is tried. The claim itself stays on
the step until the model names the act on the press that does it; nothing is
refused. Live run `run-mux6pndp-16feb842` showed why: a2 ("add the towels to my
cart") claimed on the product link read as done, so the Add to cart after the
size and quantity was never pressed.

### The framework drafts the Flow

Core writes the draft; the model edits it (user, 2026-11-25: "Drafting the flow
automatically will help in many situations, as long as the model is able and
encouraged to edit it for more efficient flows"). Before this, a step the loop
ran was only evidence (`taken`) until the model added it, and the audit counted
44 `amend_draft` decisions in one round, 28 of them refused `draft_unchanged`.
Now every call that worked is appended to the draft and put in the Flow, in run
order (`runtime/flow-authoring/draft/compose/compose.ts`). The step's
`disposition` is `kept` when it is in and `taken` when it is out, with the
reason under `drafted`, shown to the model as `out`:

| `out` | The step is left out because |
| --- | --- |
| `look` | it only looked |
| `did_not_work` | it failed or changed nothing |
| `replaced` | a rerun took its place |
| `not_the_result` | it is a read that is not one of the result's reads |
| `undone` | a later press of the same control undid it (a toggle pair, `compose/undone.ts`) |
| `dead_end` | a detour from a press that moved the state, came back to that state with nothing lasting, or a press after the result's last read that nothing lasting follows (`compose/dead-end.ts`, `compose/after-result.ts`) |
| `repeat` | it copies a step already in the Flow (`draft/second-copy.ts`): of two presses the first stays; of two reads of one list with nothing between them the later stays; and a paging loop that a later paging loop over the same list replaced, holding no result read and no act claim, goes (`compose/superseded-loop.ts`, t1073) |

The rules run in that order, on the facts the host stated on each call. The
composition is pure and idempotent, so it runs after every append and every
edit, and a later, better read moves the result while the earlier pick goes back
out. **The model's word stands:** a step the model has ruled on, and a step
carried from a saved Flow or an earlier attempt, is never recomposed
(`compose/framework-step.ts`, `isRuled`). The one exception is a superseded
paging loop (t1073): a saved Flow that paged its list twice ran both loops on
every replay (job-board run-mwyfoz8o, about 20 s each). Such a loop is taken out
`repeat` even when the model wrote it, unless the model keeps it by name, which
sets `supersededLoop` on the step (`draft/step.ts`). A step a loop covers
(`coveredBy`) stays out for as long as the loop covers it.

**The result's reads.** Every read that answer-first does not mark intermediate
is a result read; the asked table is the one the instruction's named columns
describe. Any other read is left out `not_the_result`. The `result` edit says a
read is the answer.

**Seven edits only** (`runtime/flow-authoring/draft/amendment/edits/`), each on a
step by the number the draft shows:

- `keep` puts back a step that was left out (with `act` for the act it does, and
  `place` once the draft shows a route);
- `drop` takes a step out;
- `result` says this read holds the answer;
- `repeat` repeats a step or span `over` the rows of a step, or `while` a step
  keeps succeeding, `through` a later step, or `most` times where the
  instruction gives a number; it puts in a left-out step it names;
- `unrepeat` takes the repeat off;
- `bind` lifts a value into a Flow input or a row field (below);
- `rerun` does a step again in its place with a corrected argument, kept for
  the repair rule.

There is no `add`, `take`, `reorder`, `exploratory`, `optional`, `only_if` or
`on_failed`, and no transcript mode: nothing moves a step, and a step that
should not run unconditionally is a repeat, a bind or a drop. The decision parser
leaves an amendment with any other word out as unreadable.

**There is no look command.** Every result carries the view as it then stands,
whole, and only the newest one is kept in front of the model; a step that only
looked is out of the Flow as `look`. `core.run_flow` is always offered; before
any step can run it is refused `run_flow.nothing_to_run`
(`runtime/llm/node-tools/run/flow.ts`).

### Recorded And Written Steps

A step enters the draft one of two ways, and both become the same kind of Flow
node.

- **Recorded.** `core.run_node` runs the node live; the framework drafts the
  step into the Flow when it worked, as [The framework drafts the Flow](#the-framework-drafts-the-flow)
  says. The model never adds a step: `add` on a call is accepted and does
  nothing.
- **Written.** `core.run_node` with `write: true`
  (`runtime/llm/node-tools/run/node.ts`). The host checks the call as it would
  a live one -- node, parameters, the target resolved into its frozen identity,
  the `consequences` a mutating node owes -- and stops before acting. It answers
  `resultCode: "core.run_node.written"` (`AUTOMATION_STUDIO_NODE_WRITTEN_CODE`,
  `runtime/llm/node-tools/replay/replay.ts`), `effectApplied: false`, and a draft
  statement with `ranWith`, `replay` and `written: true`. No permission is asked
  at write time, because nothing is done; the build's test and the plan-time
  `flow_step` gate gate the step with the declaration it carries.

A written step joins the Flow as it is written. Core keeps `written: true` on the step only beside the written result code, so
a host that ignored `write` and acted produces an ordinary recorded step, never
a false "written" (`runtime/llm/evidence-loop/call-record.ts`). A written step
is proposable whatever `effectApplied` says and is never `did_not_work`
(`runtime/flow-authoring/draft/step.ts`).

A live call may say where its values come from with the same forms a written
step uses: `{"$input": name}` for a value the person gave (the model is shown
the run's input names in a `core.inputs` entry), and `{"$step": n, "output":
o, "path": p}` for a value an earlier step of this round answered, a row of a
list included (`"0.code"`). Core resolves them against the run before the call
is sent, the host gets plain values, and the step keeps the bindings, so the
saved Flow replays on other inputs and other answers
(`runtime/flow-authoring/draft/run-now-bindings.ts`,
`runtime/llm/evidence-loop/bound-record.ts`, t1144). Nothing is bound by a
value being equal to an input: a literal stays a literal. A `$row` in a live
call is refused (`row_needs_write`), as is a binding that resolves to nothing
(`unresolved`) or an input the run does not have (`input_unknown`). A form the
parse cannot translate is refused `run_node.binding_refused.<reason>` naming its
parameter path (`runtime/llm/unusable-decision.ts`).

### Repeat-safe draft amendments

An amendment is refused where it would make a kept repeat unassemblable.
Withdrawing a repeat's source or span endpoint returns `holds_a_repeat`;
the author must remove or change the repeat first. Introducing routed steps
inside a repeat body returns `span_holds_routing`, identifying the affected
repeat, endpoint and routed step. This covers routing changes and putting back steps the framework left
out, while preserving valid shared-source repeats.
Refused edits retain the prior valid step state and ordering.

Rerunning a source rebinds its replacement and puts it in the old step's place
before withdrawing the old step. Loop-covered cleanup preserves referenced steps, and held feedback
renumbers repeat references when the shown draft changes. Save/assembly
validation remains strict; a refusal never silently removes a working repeat.

### What The Draft Entry Shows

The authored draft entry (`runtime/flow-authoring/draft/entry.ts`) shows, per step,
`written: true` on a written step, its parameters with every stored binding
rendered back in the form the model writes (`runtime/flow-authoring/draft/binding-render.ts`),
and, after a test, `passes`: how many times a repeated step ran. Once for the
draft it shows `inputs: [{name, test, steps}]`, the Flow inputs the proposed
steps declare (`runtime/flow-authoring/draft/flow-inputs.ts`). Its instruction (`FRAMEWORK_INSTRUCTION`) tells the
model that Core drafts the Flow from the calls that worked, which lines are left
out and why, the seven edits, that what did something lasting is never done
again for a draft edit, and that repetitive work is a loop (list with a `where`
keeping only the items to act on, act on one kept row, then `repeat` over the
listing; for a list that continues, read it, move it on once, then `repeat` the
read `while` the step that moves it on), never done by hand to every item.

### Cancelling Choices And Changed Test Evidence

The host may attach `toggle: {key, to}` to a mutating recorded step. Core
compares the opaque control key and `on`/`off`; it does not interpret browser
targets. `runtime/flow-authoring/draft/reversal.ts` removes opposite presses only when
no kept proposable step between them could use or return the temporary state.
An intervening action or exported read preserves both presses. An explicit model
decision to restore a removed step (`keep`) is preserved, and a pair with a half
the model ruled on is undone together or not at all
(`runtime/flow-authoring/draft/compose/undone.ts`). Removed steps retain
`cancels` and an `out` explanation (`undone`); their old act claims
are cleared so they cannot continue claiming instruction coverage. A drop of a
kept half runs the reversal rule only after the strand
check (`runtime/flow-authoring/draft/amendment/apply.ts`): a drop put back because it
strands a kept step never takes its partner out with it.

The host may attach `reads: <code>` to an observing recorded step: its opaque
code for the list the read reads, the same for the same list on the same page
for the whole build. Core compares codes for equality and reads nothing else.
The parse keeps it only on a statement whose `effect` is `observe` and only
when it is a code; anything else is withheld, never refused.

### A Second Copy Of A Step Is Left Out

A step that copies a step already in the Flow is left out of it, as `repeat`
(`runtime/flow-authoring/draft/second-copy.ts`; live run `run-murwdp4f-35f976d2`, C9,
added a second press of the 3-Pack link from the same results page).
Candidates are other kept, proposable steps with the same action and tool. A
changing step copies one when its `input` and `ranWith` are canonically equal
(both absent counts as equal) and both started from one known `stateBefore`;
"+" pressed twice starts from two states and is no copy. A read copies one
when both observe and propose, carry the same `reads` code, and no kept
changing step lies between them in draft order; a read after a kept press (a
filter, a sort, the next page) is no copy.

Of two reads of one list with nothing changed between them the later stays,
because it is the model's latest word on that list (run `run-mwveg5ls-0266dfe0`
kept a read with the wrong fields and dropped the corrected read after it while
the first copy won); of two presses the first stays. A left-out copy has no act
claim, no openers and no reversal. A `keep` amendment that would bring a
left-out step into the Flow while it copies a kept step is refused whole, before anything changes, as
`second_copy` with `copyOf` the kept step's shown number. Re-adding the attempt
a rerun replaced is refused on its own (`replacedBy`).

A change to the Flow's order, such as a rerun taking its place, invalidates `replayed` marks from the first changed position
onward. A successful checked rerun replaces its argument/resolved form and
uses the validated host draft declaration to update its action/tool identity,
effect and proposal metadata. It never derives an action from an arbitrary
argument field. The previous execution keeps its original identity; the new
candidate clears the old target words and replay mark. It still performs no lasting act;
verification means the revised step is runnable, not that a newly targeted
act was performed. Failed dry-run rows can show the opaque recorded
`actedOn` place; this does not claim to know the actual place a replay ran.

### `amend_draft bind`

`bind` generalizes a kept step, recorded or written, by lifting concrete
arguments into bindings (`automationStudioFlowDraftAmendmentBind`, `runtime/flow-authoring/draft/amendment/bind.ts`). Its
`input` is a JSON merge patch over the step's parameters, with or without
`parameters` around it, as for `rerun`. The bindings are written into both
`ranWith` and the shown `input`, and the first concrete argument of a recorded
step is kept once as `instance`, the evidence that the step worked with that
value. `{"$input": name}` given no `test` takes the value it replaces as its
test value. No live call is made; the Flow signature changes, so the next
completion is tested again. Everything is checked before anything is written.
Refusals, each naming the parameter's dotted path where there is one:

| Reason | When |
| --- | --- |
| `not_a_kept_step` | the step is not proposed |
| `bind_not_a_binding` | an empty patch, or a leaf that is not a binding form |
| `bind_new_key` | a leaf names a parameter the step does not have: binding lifts an argument, never invents one |
| `bind_malformed` | the form does not translate, or an `$input` with no test replaces a value that cannot be one |
| `bind_row_outside_loop` | a `$row` on a step outside a repeat span |
| `already_so` | the step already holds exactly these bindings |

The model is told each reason by `runtime/llm/draft-amendment-feedback/`.
What a bind lifts is a value a step typed, or a read's condition; a press's
control or option is never bound, with one exception: a control the step holds
as what the host found may be bound to `{"$row": <field>}`, where that field of
the row is a node (`amendment/held-control.ts`). The amendment schema and the
draft entry say so. A `bind_new_key` whose key is absent from what the step ran with but
present in what the draft shows -- the control a press acted on, such as its
`target` -- carries `control: true` and is told as that: a press has no value
to vary, its control is found by its words each run, and the step is left as
it is.

**What a step offers `bind` is listed, never guessed** (live run B7, t262).
A step's `input` is the model-safe argument it was written with; `ranWith` is
what it runs with, which a domain may have resolved -- a Web click written with
a `target` handle runs with a private selector and element identity. The model
read only `input`, bound the click's `target` five times, and was refused each
time. `automationStudioFlowDraftBindablePaths` (`runtime/flow-authoring/draft/bindable/paths.ts`)
lists the dotted parameter paths at which `input` and `ranWith ?? input` hold
the same value: read from the shown input only, so a private resolved key or
value is never named and no shown alias is mapped to what it resolved to. A
value already stored as a binding is one path; nothing inside a binding, an
array or a null is listed. It is an affordance, not a rule: `bind` still
checks `ranWith` and may accept a path not listed. The draft entry shows
`bindable` beside a step in the Flow only where its input holds a value it did
not run with as shown -- a press shows `[]`, a step that ran as shown pays
nothing -- with one instruction sentence when any step shows it. A
`bind_new_key` refusal carries `bindable`, computed by `bind` from the step it
examined rather than looked up again by number after the decision moved steps;
the telling passes it on beside the refusal, and its reason tells the model to
bind only those, never to rerun with a guessed parameter.

**Every answer to an edit says what is still to do** (`core.amendment_check`,
live run `run-musp4h2f-72e8ed99`). A refusal with no other `next` ends its
`next` with the acts and choices the checklist still shows not done
(`already_in_flow` and `already_out` led by "leave it" / "leave it out"); the
one exception is `act_already_named` for an act still to do, whose own todo is
the fault. A `no_such_step` for the number right after the draft's last step
says to run that action first with add true, since a step enters the draft
only by running (t174-w108, Cause 6). **An act moved to another step names the
step it left.** One act is done by one step (`runtime/flow-authoring/draft/act-claim.ts`):
claiming it takes it off any other step. When that leaves a step in the Flow
with no act, the answer carries `moved: [{step, act, to, note}]` saying that
step now does no act and is pressed in every run unless dropped, with the drop
to send. It is information, never a refusal and never a drop. It is told after
an amendment that moved the act, alone (`ok: true`,
`llm_evidence_loop.draft_act_moved`) or beside the decision's refusals, and
after a tool call put into the Flow with `act` that moved it
(`automationStudioLlmEvidenceClaimWrittenAct`,
`runtime/llm/decision-handlers/amendment.ts`, called from
`runtime/llm/evidence-loop.ts`).

**A rerun keeps a step's kind** (`runtime/llm/evidence-loop/rerun/request.ts`).
A rerun of a written step is sent with `write: true`, its forms translated as a
written call's are (an untranslatable one is refused `bind_malformed`). A rerun
of a recorded step whose merged argument still holds a binding is refused
`rerun_holds_binding`: it would run live, and a binding has no value until the
Flow runs. A rerun that replaces every binding with a concrete value runs live.
Undoing a `bind` is such a rerun.

## Bindings

The model writes a binding in `parameters`, at any depth. Core translates it
once, where the step is written or bound (`runtime/flow-authoring/draft/binding-forms.ts`),
into the executor's own state binding (`components/automation/parameter-bindings.ts`), so the
test, the assembler and the stored Flow read one shape and nothing new runs.

| Model writes | Stored as | Resolved |
| --- | --- | --- |
| `{"$row": "name"}` | `{"$state":{"path":"item.name"}}` | in a loop pass, from the pass's row |
| `{"$input": "query", "test": "blue towels"}` | `{"$state":{"path":"query","fallback":"blue towels"}}` | from the run's inputs, else the test value |
| `{"$step": n, "output": "port", "path": "a.b"}` | `{"$state":{"path":"$step.<id>.port.a.b"}}` in the draft; `$node.<key>.port.a.b` in the plan and stored Flow | in the test, from what step n answered in this test; in a run, from that node's output in this run |

Input names match `^[a-z][A-Za-z0-9]{0,31}$` and may not be `item`, the row's
name in run state; row fields are one path segment. A form with a stray key, a
wrong type, or a missing or `null` test is refused as `malformed` where it
sits and is never carried as a literal. Search depth is 16, as in the
executor's resolver.

**An earlier step's output (P5, t270; wired end to end in t273 S3).** `n` is a
draft position, and a position is renumbered by every withdrawal and put-back,
so the form is read against the draft as it stands when it is written
(`AutomationStudioFlowDraftBindingContext`: the steps, the position of the step
being written -- absent for one about to be appended -- the node lookup, and
`stepAt` where the numbers are not the steps' own positions) and stored under
the step's own id. Every path that writes a step passes the draft: a written
`core.run_node` call's parameters (`runtime/llm/evidence-loop-decision.ts`, with
the loop's draft and node lookup), a rerun's (`runtime/llm/evidence-loop/rerun/request.ts`, at the rerun
step's position) and `amend_draft bind` (`runtime/flow-authoring/draft/amendment/bind.ts`, against the draft
as shown before the decision moved anything, so a `$step` beside a drop
names the step shown at `n`). A bind's `step_*` refusal is `bind_malformed`
with its parameter; a call's is `run_node.binding_refused.step_*`. A step that
was run and left out (`taken`) is not refused when written: assembly refuses a
source that is not a node of the Flow. Re-seeding a saved Flow translates its
`$node.<key>` references back to `$step.<seed id>`
(`runtime/llm/node-tools/draft-from-flow.ts`), so a repair's draft carries them;
an unmapped key is left as written and assembly refuses it. `path` is optional, one or more field
names of a record output; a list index is refused, since the resolver walks no
list. Refusals: `step_binding_not_yet` when the caller passed no draft (no
caller that writes a step any longer), `step_missing` (no step at `n`), `step_not_earlier`
(`n` is the step itself or after it), `step_not_usable` (withdrawn, a look, or
failed), `step_output_unknown` (the node is known and declares no such output),
`malformed`. Shown back to the model as `{"$step": <its position now>, ...}`
(`binding-render.ts` with the draft; `null` once the step is gone).

Nothing keeps run state under `$step` or `$node`, so an unrewritten reference
is reported missing, never read. The build's test supplies each step's outputs
under `$step.<id>` from its own answer in the same walk, and only from a step
asked to run that ran (`core.replay.replayed`); each repeat pass starts with
none of the last pass's (`runtime/llm/node-tools/replay/draft.ts`, `runtime/llm/node-tools/replay/span.ts`). Assembly
rewrites `$step.<id>` to `$node.<key>`, the plan key of the node the step
became (`assemble-draft.ts`), and the executor resolves `<key>` to the one node
of the graph whose `metadata.bootstrapSymbolicKey` is that key
(`engine/automation/graph-navigation/`, `automationStudioNodeOutputReferences`),
then reads `${nodeId}.<output>` with the ordinary resolver. A key no node or
two nodes carry stays unresolved: the node fails
`executor.parameter.unresolved_state_path` before it runs.

**Assembly checks** (`runtime/flow-authoring/bootstrap/authoring/draft-bindings.ts`, run
on the assembled plan by `assemble-draft.ts`). A `$state` survives
normalisation unchanged on string and array parameters
(`runtime/flow-authoring/bootstrap/authoring/values.ts`, `runtime/flow-authoring/bootstrap/authoring/normalise.ts`). Then, read from the plan's
graph:

- `flow_draft.row_binding_outside_loop`: a row binding on a node not reached
  from a For Each's `body` port. A span repeating while a check holds has no
  For Each and no row, so a row binding there is refused too.
- `flow_draft.input_shadowed`: an input named `item`, or named as an output port
  of any node the plan uses, because a node's bare output keys enter the same
  run state and would overwrite it.
- `flow_draft.input_conflict`: one input name given two test values by the
  proposed steps (`automationStudioFlowDraftInputs(...).conflicts`, checked in
  `assemble-draft.ts`), naming both values and the steps. A run that supplies no
  value would use one at one step and another at the next.
- Earlier outputs (`assemble-draft.ts`), each naming the reading step:
  `flow_draft.step_binding_source_missing` (its step became no node of the
  plan: withdrawn, or not in the Flow), `flow_draft.step_binding_not_earlier`
  (its node is the reader or after it),
  `flow_draft.step_binding_unknown_output` (the registry's definition declares
  no such output), `flow_draft.step_binding_conditional_source` (the Flow does
  not always run it: optional, only-if, a fallback, an answered interruption),
  `flow_draft.step_binding_repeated_source` (it is a member of a repeat the
  reader is not in, so the reader would get whichever pass ran last).

**Flow inputs.** A Flow input is declared by its first `$input` binding, and
its test value is that binding's fallback: the value the build tests with, and
the value a stored Flow runs on when a run supplies none (the executor reads
run inputs first). A name given two test values is refused at assembly
(`flow_draft.input_conflict`, above).

**Not built.** The plan's
`inputs`, the Flow's `interface.inputs` (so callers and the panel can see and
fill an input) and declared defaults on root runs; until then an input exists
only as the bindings' fallbacks. P6: row anchors from the list reader, so two
rows with equal values can be told apart; until then such a pass is ambiguous
to the page.

## The Build's Test

The test is the replay walker, not a graph run
(`automationStudioFlowDraftReplaySteps`, `runtime/llm/node-tools/replay/draft.ts`,
with the span logic in `runtime/llm/node-tools/replay/span.ts`). Running the
graph would lose reanchoring, site memory (`remembered`), sometimes-present
steps, withheld excusal and per-step verdicts; the walker sends the same calls.

### The Walker

- **Straight steps** are sent as before. A step holding bindings has them
  resolved by the executor's resolver (`resolveAutomationNodeParameterValues`)
  against no run inputs, so an input takes its test value; a path that does not
  resolve fails the step `core.replay.unresolved_binding` and sends nothing. A
  step with no binding is sent byte-identical to before.
- **List spans.** At a `repeat` whose `over` step's node declares an array
  output (the rule `runtime/flow-authoring/bootstrap/authoring/draft-routing.ts` uses),
  the rows are that step's `outputs[<port>]` in this test's answer
  (`AUTOMATION_STUDIO_NODE_OUTPUTS_KEY`). Each member runs once per row, in
  order, call ids `<callId>.pass.<n>`: with the row under `item` only when its
  node declares an `item` input (the assembler wires the row to exactly those),
  with its bindings resolved against `{item: row}`, and, when it carries a
  row, without the explored row's `produced`.
- **While spans.** At a `repeat` over a check, the body runs and the check is
  asked again until it stops replaying. A while span whose body is a lasting
  act runs one pass: the test never does the act that would end the loop.
- **Do-while spans** ([a list that continues](#a-list-that-continues)). At a
  `repeat` whose routing says `while`, the plan is made from the routing
  alone and needs no listing. The members run pass by pass, call ids
  `<callId>.pass.<n>`, as the Repeat node runs them in the Flow. After a pass,
  the last member answering `core.replay.ended` (`replay.ts`) is that pass
  passing and the loop ending, as a next-page step's `ended` route leaves the
  Flow's loop; `replayed` runs another pass; any other answer is that
  member's pass failing, and the loop goes no further. `ended` from any other
  member, or outside a do-while, reads as `failed`. A last member the test
  only checks (`replay: "verify"`) never moves on, so the span runs once.
- **No count of passes ends a span** (t1131). A list runs every row. A do-while
  ends by its last member, or at an author's `most`, which is no failure, as the
  Repeat's `done` is none. A do-while, and a while whose check still holds, fail
  their last member `core.replay.no_progress` once three passes in a row made no
  progress, by the engine's own rule ([what progress is](#what-progress-is)).
  Under an author's `most` a pass no state was seen in is not counted, for up to
  1,000 of them.
- **No rows known** -- the list step was verified or failed, the host sent no
  `outputs`, the rows are not records, or the caller gave no `nodeOf` node
  lookup -- leaves the span unplanned: it runs once on the explored row and is
  excused as a repeat, exactly as before t252. Every place a build runs the
  walker passes `nodeOf: nodeDescriptions.definition`: the evidence loop's
  dry-run gate and tools, the stopped round's test (`runtime/service.ts`) and
  `core.run_flow`.

Each member's outcome carries `passes: [{pass, status, resultCode?}]`; its
status is its first non-passing pass's, else `replayed`. A pass answering
`remembered`, `present` or `verified` passes. Observations carry `pass` and
`of`.

### Lasting Acts And Excusal

A member's mode is the same on every pass
(`automationStudioFlowDraftStepReplayMode`, `runtime/flow-authoring/draft/verify-only.ts`):
a step with a declared lasting consequence, or one claiming a lasting act of
the person's, is sent `replay: "verify"` once per row, and is never pressed. An act
of the person's is lasting by its kind (an add, save, claim, move or submit), by
a quote of the build's instruction read that grounds it (a split act by its
original clause), or when the read answered it with a class or left it
unanswered; any other act -- a setting or an open the read neither quotes nor
answered as lasting -- runs again (t174-w107,
[the instruction's read](llm-flow-bootstrap.md#permission-on-the-authoring-path)).

**A step the test ran per row is excused only by a withheld act.** The verdict
(`runtime/flow-authoring/draft/dry-run.ts`) never exempts an outcome that carries
`passes` as a step the Flow does not always run; only `withheldBy` -- it needed
what an earlier checked lasting act would have done -- excuses it, and its
outcome then says `excused: "withheld"` (`runtime/flow-authoring/draft/excused.ts`). A
repeat that failed on some rows therefore blocks the completion.

### `not_reached`

The dry-run gate (`runtime/llm/node-tools/dry-run-gate.ts`) refuses
`llm_evidence_loop.full_run_required` with the word `not_reached` for a written
step the test never ran on a row: a member of a list span whose list returned
no rows in the test (`passes: []`), or a member of a span the test could not
expand that did not pass on the explored row. In a span the test could not
expand, a recorded member bound to the row is refused the same way: its `$row`
value had no row, so its call failed `core.replay.unresolved_binding` and its
bound form never ran. A recorded member of a zero-row span is not refused (it
ran while exploring), nor is a member excused as withheld. The sentence the model is shown names both causes and what to do
(`runtime/flow-authoring/draft/full-run-required.ts`).

### The Unchanged-Replay Guard

A refused Flow completed again unchanged is replayed at most twice; each
refusal of a Flow whose signature equals the last refused one carries the line
`unchanged`, naming the steps to change. A failed per-row pass with no
`withheldBy` is named as a step to change. Written steps and bindings change
the Flow signature through `ranWith`.

### Part Runs

`core.run_flow` (`runtime/llm/node-tools/run/flow-part.ts`) runs the same
walker with no reset and no reanchor. A span expands only when its list step is
inside the range; otherwise it runs once on the explored row. A pass that does
not pass stops the run there, as a step does.

### What The Judge Reads

The build-test summary (`runtime/result-verification/build-test/summary.ts`)
gives a repeated step `passes`: one line per pass with its outcome and
observation, named by the label its list read gave that row
(`pass-lines.ts`, `span-rows.ts`; labels come from the already-screened
`readRows`, never from the row's values), and `buildTest.inputs` once: the
Flow's inputs at the values the test ran on, a sensitive test value written
`(withheld)` (`test-inputs.ts`). A repeated step's own target words leave out
its template row by the domain's `rowContextKeys`. The judge is told each pass
is judged against its own row (`runtime/llm/diagnosis-instructions.ts`), and
the request pre-flight re-screens each pass and each input value for denied
keys (`runtime/llm/harness/request-evidence-check.ts`). Rows and `item` never
reach the model: `outputs` is carried, never shown, and the step log writes an
`item` and `outputs` as field names only (`runtime/llm/step-log/field-names.ts`).

### Parity With The Executor

The walker and the executor's For Each are two interpreters of one loop. They
share the list-port and `item` rules with `draft-routing.ts`, the resolver, and
the For Each bound. The pin is
`runtime/llm/node-tools/tests/replay-parity.test.ts` (t252 w7): one draft with
a Flow input, a list, a repeat holding a row-scoped press and a row-bound step,
and a step after the loop is assembled, run by `runAutomationStudioGraph` with
fake native nodes and by the walker with a fake host, and both must send the
same node, resolved parameters and `item`, in the same order. Defaults the
assembler writes onto plan nodes are dropped from the comparison while they
hold exactly their default.

End to end, `framework/automation-service/tests/service-authoring/tests/confirm-requests-build.test.ts`
builds "confirm every friend request with 5 or more mutual friends" through the
service with a scripted model and judge: eight requests, three kept. The test
checks the Confirm once per kept row with that row as `item`, presses nothing
and names no excluded row; the judge reads three passes; the stored Flow has
one For Each over the list, the Confirm inside it bound to `item.name`, the
explored row's name nowhere, and `metadata.declaredConsequences` kept. Its
variants cover a written Confirm, a Confirm that declares nothing lasting
(checked once per kept row too, never pressed, because confirming is a submit
and lasts by its kind), and zero kept rows (refused `not_reached`).

## Consequences

A written step declares `consequences` exactly as a live one, and the host
refuses a mutating written node without a readable declaration. The
declaration travels in `ranWith` into the plan node's `consequences`, so the
plan-time `flow_step` gate and the test's per-pass gate see it; `bind` keeps
it. A materialised Flow node keeps its plan node's declaration as
`metadata.declaredConsequences` (`runtime/flow-authoring/bootstrap/adaptation.ts`; `[]`,
"nothing lasting", is kept, an absent declaration is left off). **Nothing reads
it at run time:** a plain run of a stored Flow gates nothing per node, for
recorded and written steps alike. Gating stored runs on it would change what
every stored Flow does when it runs, which is the user's decision.

### Advisory action-claim feedback

An explicit act claim on a control whose wording does not name that act now includes informational claimSaid feedback. It preserves the claim and coverage; whole-Flow judgement remains authoritative. The feedback asks the author to review the actual control and add a distinct executable step when needed. A checked rerun verifies an existing target and does not add the claimed action. Existing act-kind vocabulary recognizes legitimate action wording; blank controls and set/open choices avoid speculative warnings.

### How one decision's step numbers are read

Every step number in one `amend_draft` -- `step`, `through`, `over`, `while`
-- names the step as the draft entry the model was shown numbered it, and the
draft the model reads next is numbered 1..n in the order the steps then stand
(`runtime/flow-authoring/draft/amendment/shown-numbering.ts`). No edit moves a
step, so the order is the order the calls ran in; a listing that must come
before its act is read first, and a read the draft needs after an act is a new
read run there. Live run `run-musr9pv3-f4bf6256` once sent `15 reorder to 14,
15 repeat over 14` and put the repeat on its listing, which is why numbers are
read against the draft as shown. The amendment schema, the draft-entry telling and
the refusal feedback say how numbers are read.

**A repeat is checked once the decision's edits are done**
(`runtime/flow-authoring/draft/amendment/repeat-revalidation.ts`,
`automationStudioFlowDraftRepeatOrderProblem` in
`runtime/flow-authoring/draft/routing.ts`). A repeat the decision wrote that
cannot run -- its `over` not before it, or its `through` before it -- is taken
back and refused `over_not_before` or `no_such_position`. The old
`repeat_taken_off` entry, which reported repeats a move broke, is gone with the
move. `unrepeat` below is how a repeat is taken off by hand.

**An amendment preserves repeat dependencies and bodies (t981, F26).** After
the decision's refused withdrawals settle, a `drop`
of a kept repeat's source or endpoint is restored and refused as
`holds_a_repeat`. The refusal names the head and whether the withdrawn step
was `over`, `through`, or the while-loop's last step. Remove the repeat with
`unrepeat`, change its reference, or withdraw the head as well before removing
its dependency. Routing written by the decision that would put another routed
step inside a repeat is restored and refused as `span_holds_routing`, naming
the head, endpoint and conflicting member. When both statements were written,
the outer repeat is refused. Assembly's adjacent and overlapping repeats over
one source still merge into one span; a new shared-source repeat that extends
that span over routed steps is refused too. Implicit optional interruption
steps count as routing. Putting back a previously routed step is
checked on a prospective copy first; an amendment that introduces a routed
body is refused before changing settings, claims or disposition.
Save-time validation remains unchanged.

A successful rerun transfers routing, rebinds every reference and takes its
original position before the replaced attempt is withdrawn. This keeps the
withdrawal check from rejecting a valid replacement and lets loop-covered
settlement inspect the actual new order. Loop-covered settlement never removes
a step that another kept step's routing still names.

### Removing an accidental row repeat

The unrepeat draft amendment accepts only step and change. It removes a repeat on that step without changing the input, act claims or disposition, and invalidates replay marks from that step onward. Existing keep and keep with act preserve intentional repeats. Quantity-is-a-repeat feedback names unrepeat on the beginning of the repeated span, followed by the item quantity control; missing cart actions still prevent completion.

**A repeat over a step written after it is told the fix this draft needs (t195-w47).** When the Flow is written, a span whose `over` comes after it is refused `flow_draft.repeat_not_after_its_source` (`runtime/flow-authoring/bootstrap/authoring/draft-routing.ts`), and the sentence now depends on which step is out of place. A step another span repeats over, or a step with a list output, is a listing, which runs once and never repeats: it is told to take its repeat off with `unrepeat`, a listing nothing repeats over also to repeat the act over it instead. An act whose listing merely comes after it is told to read the listing first and repeat over that read. A step repeating over a later check, which may be either, is told both. A span over a listing whose own repeat was refused is told the same `unrepeat` of that listing, rather than that a branch or loop runs it. Each amendment is written out with the step numbers it takes. Live run `run-musr9pv3-f4bf6256` (decision 0072) had a listing at step 15 repeating over the Confirm at 16, which repeated over 15; the one sentence it had told step 15 to move step 16 ahead of it, and the model looped fifteen turns. The completion's feedback (`runtime/llm/harness-options/bootstrap-completion.ts`) carries the sentence of each of draft-routing's six refusal codes, which quote only step numbers and the amendment; before, the issue feedback dropped them and the model saw a code and a path.

**A read before the last act asks for a new read, never a move (t195-w47, R18).** When every read giving the instruction's named columns runs before the draft's last act step, the note beside the draft (`runtime/flow-authoring/bootstrap/authoring/instruction-record-columns.ts`, through `runtime/llm/harness-options/draft-acts.ts`) says to run a new read after that step and add it, and to leave the reads before it where they are; of an act in a repeated span, that the listing it repeats over stays before it. "The draft needs a read after step N" had been read as "move the read": in the same run the model moved the loop's own listing after the act that walks it.

### A list that continues

Read-list redesign, stages S1 and S2 in Core; the web domain's side is S4 and
S5. A list read reads one page. A Flow goes through a list that continues
with three steps: the read, a step that moves the list on (the web domain's
Next page node, `web.output.dom-next_page`, whose outputs are `success`,
`failed` and `ended`, `ended` meaning there is no further page), and a
do-while repeat on the read through that step:
`{"step": <read>, "change": "repeat", "while": <next page>, "most"?: n}`
(`runtime/flow-authoring/draft/amendment/schema.ts`; `through` defaults to `while`).
The parse (`runtime/llm/evidence-loop-decision.ts`) drops as malformed a
`while` with `over`, a `most` without `while`, a `most` that is not a whole
number from 1, and a `through` that differs from `while`. The routing is
`{kind: "repeat", through, while, most?}` (`runtime/flow-authoring/draft/routing.ts`,
`automationStudioFlowDraftRepeatIsWhile`): the span, from the read through
the moving step, runs, then runs again while its last step succeeds. Absent
`most`, no count of passes applies: the loop runs until its last step ends it,
or fails for repair once three passes in a row got nowhere (`repeat.no_progress`). `over` keeps its two
meanings, a list loop and a while loop whose check comes first. Every step
between the read and the moving step is in the span and runs on every pass
(a dialog dismissed, a wait).

**Assembly** (`runtime/flow-authoring/bootstrap/authoring/draft-routing.ts`) writes
`prev -> loop (Merge) -> pass (builtin.control.repeat).body -> read ... last`,
with `last.success` back to the loop's Merge, every `branch`-role output of
the last step's node (`ended` for Next page) and the Repeat's `done` into an
exit Merge, and the exit falling into the step after the span. The Repeat
node (`components/automation/control-flow/repeat.ts`) is a pass counter: it keeps its
count through `context.iteration` as For Each does, routes `body` with
`{pass: n}` while fewer than `most` passes have begun, when its author wrote
`most`, and otherwise routes `done`, a success whose message says the loop reached
its most passes, and the Flow carries on. Neither an `ended` exit nor the bound fails the run; a
`failed` from the last step is a failure as anywhere else. A do-while whose
last step declares no `branch` output and that carries no `most` is refused
`flow_draft.repeat_while_never_ends`, and one on the Flow's first step is
refused `flow_draft.repeat_not_after_its_source`.

#### What progress is

One rule, in one place (`engine/automation/progress/`; t1131, user, 2026-10-02: "if
it keeps looping back to the same step and not progressing enough times, it
should count as failed"). A pass of a loop makes progress when one of its steps
stores a row no earlier pass of that loop stored, or is in a state that loop has
not been in. Coming back to a state it was in is none: the same thing loaded
again, two views taking turns. A pass nothing can be seen of is none either. Each
step is weighed once, as it settles, against the loop's own set of digests, which
is kept for the run, per frame, across every time the loop is entered again on
the same item of the list loops around it. A called Subflow's steps count for the
pass that called it.

A row is told apart by its own fields: what a read mints afresh each time (a
key starting `$`, a handle, an evidence reference; `minted-field.ts`) is no part
of it (`stored-row-digest.ts`), so the same rows read again store nothing new.
And a row is progress by what it holds that the run was given
(`own-making.ts`). What the run makes itself, a loop's pass number, a constant,
a sum or a random number from Core's own nodes, a variable only such values
were written to, makes no row new: rows a step of Core's own wrote out are
weighed by the fields bound to something a host, a called Flow or a person
gave, and not at all when there is none. A Repeat that only numbers its own
passes therefore ends as one storing the same row again does, unless its author
wrote `most`. Not told apart, and so still counted as given: a value this frame
did not see made (one a called Flow's caller handed it, one a run carried over a
park), a variable read by a binding rather than Get Variable, and the output of
any node outside the list in `own-making.ts`.

A state is compared by digest: the host's own (`stateDigest` on a captured
snapshot, which leaves out what differs between two captures of one state), else
the digest of the snapshot's summary.

| Who reads it | What it does |
| --- | --- |
| `repeat-progress/` | A Repeat whose last three passes made no progress fails its arrival for the next one, `repeat.no_progress`, and the Flow goes to repair. Under an author's `most`, a pass no state was seen in is not counted, since that number ends the loop, for as many as `AUTOMATION_STUDIO_MAX_UNSEEN_PASSES` (1,000, a safety bound on the number itself). |
| `iteration-allowance.ts` | Without a caller's own `maxSteps`, a run may take 250 steps in a row without progress (`AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS`). A Repeat's pass that begins after one that progressed (or one its author's number asked for and nothing could be seen of) holds `maxStepsPerIteration` steps of its own when that is more, counted from the arrival that begins it; they go back when the loop's head is arrived at again or a step settles outside the loop, so a cycle the run goes round after or beside a loop has only the 250, counted from where the pass's steps went back (what a pass took on its own is not held against the steps after it). The written number is held to `AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS` (10,000, a safety bound on the number itself): more is refused in plain words where a Flow is saved, imported, compiled or patched (`flows/executable/validation/steps-per-pass.ts`), and a stored one is held to it where it is read. A parked run carries no more than its progress gave it. A node's first success, a For Each item not reached before and each of that item's steps, a new row, and a loop's new state are progress; a pass, a list read again and a repeated visit are not. A retry is not one of those steps: how often one arrival at a node may try it is its policy's. The ending says how many steps got nowhere, after which node and step of the run, and where it stopped. |
| `state-routing/progress-guard.ts`, `step-loop/lifecycle/route-guard.ts` | A run may be sent back to one place three times with no progress in between; the next return fails the step. After a route that is taken, the steps and items walked again are given their steps again. |
| `runtime/llm/node-tools/replay/span.ts` | A build's test of a repeat, over the same tracker. |

Between steps a run gives the process a turn, one every
`AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS` steps (`step-loop/turn.ts`): a run whose
steps never leave the thread, with or without a command run to check, holds no
timer, deadline, Stop or other run up. The runtime repeat guard reads the list a
For Each holds once, for the list the loop holds
(`engine/automation/repeat/checkpoint.ts`), so a pass costs what its own item
costs however long the list.

No saved Flow's run is given a `maxSteps`: it ends by its end, a failing step, a
person's Stop, its deadline, or these.

**The route comes from the dispatch** (`framework/automation-service/io-policy.ts`,
`engine/automation/node-execution/`). An action names the route a success
takes by putting `route: "<output id>"` in its result payload. The executor
keeps it only when the node's definition declares that output with role
`branch` (an importer node's declared outputs travel from
`runtime/native-nodes/native-node-runtime.ts`); otherwise the route stays `success`. A
failed dispatch is `failed` whatever it says. The build's test reads the same
answer as `core.replay.ended` ([the walker](#the-walker)). A stored do-while
Flow reads back as that routing on the read
(`runtime/llm/node-tools/{seeded-loops,draft-from-flow}.ts`), so it can be
repaired.

**Collection.** By default, each pass of the read is a new attempt, so it appends a new
batch to the read's own dataset: assembly always writes an extraction's
`recordOutput` (`runtime/flow-authoring/bootstrap/authoring/assembled-record-output.ts`),
its id the slug of the step's words then its stable step id
(`<slug>-<stepId>`), its write mode `append` unless the model wrote
`replace`. An explicit `purpose: "intermediate"` instead retains validated
rows for computation and row loops without writing an answer dataset; it
cannot satisfy an answer-table requirement or remove read/action evidence.
Absent purpose still means an answer, including automatically derived outputs.
What the run keeps of answer rows is decided when the run ends: see
[record outputs and run-end processing](../automation-studio-native-nodes.md#record-outputs-and-run-end-processing).

### Selecting a terminal recovery cause

Terminal recovery selects the newest failed or unknown attempt that has no later successful attempt of the same node. Both canonical execution callbacks and the durable annotation fallback use this selector. It preserves every historical attempt and the actual run status: a graph can still fail after all action faults have healed. Genuine unresolved failures and result-refutation attempts remain eligible, while no unresolved attempt retains the provider-free no-failed-attempt refusal.

### Lasting acts from counted-object instructions

When one original instruction clause names multiple counted objects, each parsed act keeps its own display quote and parser-owned source clause/object provenance. On the quote path of the lasting-act rule (`instructedLastingActs`, `runtime/flow-authoring/bootstrap/action-permissions.ts`), the cached consequence read attributes such an act only when a grounded quote includes that child object and matches the original clause or display quote: a combined clause grounds both objects; a narrow sibling quote or shared verb grounds neither. The quote path is one of the three in [Lasting Acts And Excusal](#lasting-acts-and-excusal); split adds are lasting by their kind whatever the read quoted, so build tests check them and never press them again. In the read itself, a split act's answered classes are recorded as entries quoting its original clause, because the assembled display quote is not the person's words; sibling splits of one clause give one entry per class. Dotted choice IDs remain ordinary preparation, and this attribution changes no permissions or normal Flow execution.

### Checked configuration and prior execution

An accepted verify-only rerun stores its replacement as checkedCandidate with performed=false and intended act claims. Its old performed record stays under priorExecution tied to the original arguments; old state, output and resolved configuration cannot prove the replacement ran. The candidate remains authorable without acquiring the stronger written contract. Following test marks are invalidated, zero-row candidates remain not reached, and binding a candidate does not invent an executed instance. A separate historical lasting-effect guard keeps subsequent reruns read-only even after current effectApplied becomes false. Ordinary explicit actions and their existing permission gates remain unchanged.

A refused nonexistent-step amendment names the steps the draft holds; a new action is made by running it, which puts it in the Flow when it works, with an intended act where appropriate. Its returned draft position is used for later edits. The feedback changes no action permissions or execution behavior.


### Declared arrival evidence

Restoration and instructed-act evidence classify arrival using the runtime binding's existing runsNodes.arrival opaque node identity and declared parameter. Only that action and parameter can match the start location, with resolved arguments taking precedence. A nonarrival action carrying stale location arguments cannot be refused as merely arriving; absent a declaration, arbitrary strings do not confer arrival. The same declaration reaches completion restoration, model/stopped checklists and build-test judge summaries. Other plan location comparisons remain unchanged; this classification does not invent performed evidence or alter permission, replay or host effect semantics.

### The route the person named

A step may say which places on the route the person named it is on (`place`,
stored as `places`; `runtime/flow-authoring/draft/route-places/`), once the draft shows
that route (`route` in the draft entry). Many steps may be on one place, one
step may be on two, and a claim replaces only that step's own; `none` clears
it. An amend_draft `keep` with a `place` that changes nothing is refused `already_so`; no
refusal reason of its own exists. A rerun carries the step's places to its
replacement, and a stopped build's stored draft keeps them. Completion holds a
named route to these claims (`runtime/flow-authoring/draft/route-places/coverage.ts`,
`runtime/llm/harness-options/draft-route.ts`), as
`docs/architecture/automation-studio/llm-flow-bootstrap.md` describes.

### Continuing unfinished creation

The existing flow.explore chat capability builds or continues eligible creation in the same Flow. Continuing the saved goal omits instruction; a genuinely changed goal can make old draft evidence incompatible. flow.improve remains for a Flow with applied steps and retains its apply confirmation. Service target validation and exact incomplete-draft dependency digest/instruction-ID compatibility remain authoritative, and a catalog name alone does not establish successful work. Saving an identical canonical active generation goal returns the existing document without changing its timestamp or digest; changed or disabled goals retain the normal write path. No new capability or automatic fallback is introduced.

An automatic reauthor build retries once only after a canonically classified
transient provider request failure: rate limiting, network failure, timeout,
or a retryable HTTP server error with matching provider provenance. Public
`retryable` also permits a person to continue an unfinished draft; it does not
authorize another automatic build after budget, iteration, unreadable-reply,
unchanged or no-progress endings. Each actual attempt retains its accounting
and append order, and a permitted retry receives only the remaining repair
purse. Approval or application failure after an adaptation exists cannot
trigger another generate. Internal HTTP retries remain within their original
logical provider question.

### No build-call allowance (t1056)

A build's purse is dollars, never a count of calls (user, 2026-11-24: no count
of calls ends a round). The public `resolveAutomationStudioLlmBuildCallLimit`
reader still parses `FLUXIQ_LLM_BUILD_CALL_LIMIT` under
`FLUXIQ_LLM_BUILD_CALL_LIMIT_SCOPE=test`, but neither the service's creation
purse nor the session-key resolver reads it any more, a Flow stores
no call count (t1149 removed `llmExecutionSettings`), and a project build carves each
brief's allowance in dollars only. A build whose model never finishes ends when
its purse cannot pay for the next question.

The creation purse admits each logical provider question before sending it,
against its money. Internal HTTP retries share the original question's hold.
Reader, decision, repair-round and judge questions share the purse;
deterministic replay consumes none. The judging reserve is kept back from
nonjudge questions, without recording the reserve as paid usage.

Failed builds can publish optional root `totalProviderCallCount` from the
actual current purse. This aggregate is separate from evidence-loop decision
count and includes settled questions outside the loop. Legacy absence remains
unknown; setup failures before a purse exists do not acquire an invented zero.
Call-refused judging preserves actual usage and reports its settled question
delta, including zero when nothing was sent. Whole-test, current-signature,
lasting-effect and permission gates remain authoritative.

A failed build's diagnostic may also carry `instructedConsequences` (t728,
`runtime/flow-authoring/bootstrap/generation-failure/diagnostic.ts`): the consequence classes the permission
gate read the instruction as asking for (`move_money`, `delete`,
`send_or_publish`, `modify_existing`, `create_new`), deduplicated, in Core's
order, present only when the gate read the instruction and it asked for at
least one. Only classes are kept, never the gate's quote, instruction id or
digest, so no person's words reach a diagnostic. The parser refuses an empty
list, an unknown class, a repeat or another order.

Each re-author attempt (`metadata.resultReauthor.attempts[]`, and the latest
fields on the marker) carries the same `instructedConsequences` and `calls`:
the build's `totalProviderCallCount`, or, when that is absent, the build
purse receipt's `charged.calls` where the receipt was observed and consistent;
a cost-bound re-author that never started has `calls: 0`. A re-author that
ended on an empty provider balance has
`code: "flow_bootstrap.provider_balance_exhausted"`.

### Paging Evidence Sent To The Result Judge

This describes the read account as the code has it today, in which a read's
account may still carry pages it followed, a stop and a page bound. Under the
read-list redesign a read reads one page and the Flow pages with a do-while
`repeat` ([a list that continues](#a-list-that-continues)); stage S3, not
done, retires this paging account
(`runtime/result-verification/read-account/`) in favour of the loop's passes.

The result verifier adds paging wording to its provider-facing summary copy after unread-column annotation. A consistent observed end with no truncation and plausible page counts states the observed end and omits the authored page limit on that copy. Real page-bound termination retains the limit and incomplete-list advice. Missing or unknown stop, contradictory truncation, impossible counts and an absent first-page continuation control retain the facts and uncertainty. This projection changes no verdict, default bound, executed read or durable raw account; the saved evidence remains available unchanged. Owner regressions cover the actual judge request as well as the projection boundaries; live extraction acceptance remains a separate requirement.

### Unusable decision field feedback

Strict provider grammar still refuses extra decision-envelope keys. For a
known misplaced tool-call write flag, the next decision receives the constant
response.decision.write path and supported response.decision.input.write
location. Only this closed grammar metadata is carried through the unusable
decision error and model feedback; arbitrary key names, values and provider
messages remain withheld. Feedback does not execute the rejected call or
change its permission requirements.

Paid usage is independent of reply readability. A rejected schema reply keeps
its parsed numeric usage through the unusable-decision error, aggregate and
trace; an unreadable reply account remains a compatible fallback. An explicit
partial account can retain known cost without inventing token counts. The
active creation purse already settles these calls before schema refusal; this
reporting path neither charges them again nor changes the spend ceiling.

## Verification Accounting At Settlement

The bounded runtime result check retains each actual completed intervention
before starting confirmation. A private collector closes when the outer check
settles; timeout, abort or error fallback keeps genuine completed paid usage,
and late responses cannot append to the saved terminal record.

An unfinished verification has unknown request accounting. It cannot publish a
synthetic zero ledger or qualify a deterministic replay. The existing public
zero-provider helper now requires affirmative completed verification as its
third argument; omitted proof returns unknown. Ordinary completed no-model
checks remain explicit zero when no prior/current gate or intervention exists.
This narrows old two-argument absence inference. It adds no provider wrapper,
request counter, pending-call cost estimate or verification-local total claimed
as whole-run usage. Existing request admission, retries, policies and provider
identity remain unchanged.

Independently observed mocked-transport regressions cover pending first check,
paid first check followed by pending confirmation, unsent input refusal,
completed no-provider checks and prevention of late writes. Actual public
FluxIQ disabled construction also executed a saved native Flow, preserving a
nonempty fixture key/session and publishing explicit zero with fresh network
and key-release observers. Live browser saved reuse remains separate.

### Terminal coverage after optional steps

An optional step's success path may contain `only after:` steps before its
failure path joins it at a Merge. When a run takes that validated optional
way past directly into the join, the guarded success chain is not required
to execute. This also holds when every pass of a repeat span bypasses the
chain and the Flow ends at a final read without an explicit End. The executor
uses the same bounded, nonbranching optional-shape rule as absent-step skips
and recovery; it does not exempt general untaken branches, disconnected nodes
or required continuations.

A loop that ran no passes -- a For Each over a list its conditions kept no
rows of, a Repeat or Loop that never took its `body` -- leaves the nodes only
its body leads to unvisited by design, and they do not fail the run
(`engine/automation/graph-navigation/zero-pass-loop.ts`). A node the loop's other
routes also reach is still owed. A judged trial's feedback lists each list
read with the rows it saw and kept and what each of its conditions rejected
(`framework/automation-service/service/candidate-trial/reads.ts`); a read that kept none is said as a valid
outcome whose conditions must all hold, never as a connection fault.

Terminal coverage and unmatched-route failures carry closed Core codes
`executor.graph.unvisited_nodes` and `executor.graph.unmatched_route` on the
frame trace. Candidate trial feedback explains these as graph endings and
names the connection correction, separately from successful step outcomes.
It never forwards the frame's free-text message, node identifiers, page text
or selectors. An untested or incompletely executed candidate still cannot
complete or be promoted.

## Collection and result-processing guidance

Answer-first guidance `answer-first.3` treats the current task's final result as
the completion target. It gathers required pages during that task, including
by executing the general paging loop forward, while leaving a reusable Flow.
Safe condition, identity, mark and date fields remain original evidence;
requested output columns are a view and explicit exclusions remain authoritative.

Where a task declares automatic processing, Core applies that declaration to
retained candidate rows. The model does not need a processing-tool call after
each read. The offered tool can supply a missing declaration or amend criteria
from evidence. Legacy build-only requests retain their supported saved-result
processing and may leave execution for later. Missing source fields require
source evidence, never a weaker condition or invented value.

Result processing does not select the rows a repeat acts on. The listing must
narrow action targets before any lasting act and provide the action order
where it matters. Generic decision prose, loop diagnostics and answer-first
guidance preserve that boundary. Prompt pins regenerate from the actual
producer under `FLUXIQ_UPDATE_SYSTEM_PROMPT_PINS=1` in the owning
`runtime/llm/deepseek/tests/system-prompt.test.ts` check; normal tests only compare
pins. Provider-task snapshots use Vitest's explicit snapshot update mode.
