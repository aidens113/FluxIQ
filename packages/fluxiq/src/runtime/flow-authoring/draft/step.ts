// One step of a draft: an action the loop took, as it happened.
//
// The draft exists because authoring used to be a separate act from exploring.
// A loop explored, and then, at the end, the model wrote down what it
// remembered doing -- and what it remembered was bounded by what was still in
// front of it. The window keeps the newest result of each tool first, so a
// build that pressed five controls had all five results under one tool id and
// only the last was certain to be visible when it wrote the result. It did not
// forget its earlier presses; it could no longer see them, and a live build
// produced a result with every one of them missing.
//
// So a step is appended the moment it happens, and the loop carries the list to
// the end. What is appended is what the loop observed -- which action, the
// argument it was given, whether it changed anything -- rather than what the
// model later says it did. Appended is not added: a step the model runs is
// evidence of what works, and it is the model that decides which of them make
// the Flow (`taken`, below).
//
// **A step is opaque.** `actionId` is a name Core does not interpret and
// `input` is the argument it was given, carried so a kept step can be written
// down or run again. Nothing here knows what kind of thing is being automated,
// which is the property that lets one draft serve every domain.
//
// The shape is deliberately the one `runtime/exploration-reduction/` already
// reads -- an action, its argument, whether it looked or changed something,
// whether it worked, and a state digest either side -- so a draft reduces
// through the reducer that is already there rather than a second one written
// beside it.

import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioFlowDraftScheduledCandidate } from "./scheduled-candidate/index.ts";
import type { AutomationStudioFlowDraftReplayOutcome, AutomationStudioFlowDraftStepReplay } from "./dry-run.ts";
import type { AutomationStudioFlowDraftStepRouting } from "./routing.ts";

/**
 * Whether a step only read the state or changed it.
 *
 * The same two words the evidence loop's tool table and the exploration
 * reducer use, deliberately: a second vocabulary for the same distinction is
 * how the two come to disagree about one action.
 */
export type AutomationStudioFlowDraftStepEffect = "observe" | "mutate";

/**
 * Whether a step is in the Flow, and on whose word.
 *
 * `taken` is where every step the loop appends starts: the step ran and is
 * evidence, and the framework then drafts the Flow over every step
 * (`./compose/`), leaving it `kept` when it is in and `taken` when it is out,
 * with why under `drafted`. The model edits that draft (`./amendment/edits/`):
 * `keep` makes a step `kept`, and `drop` makes it `dropped`, "this should not
 * be in the result at all". `exploratory`, "I did this to look around", is no
 * edit any more; it is still read on steps carried from a draft saved before
 * the framework drafted, and on a restored withdrawal
 * (`../../llm/evidence-loop-decision.ts`, `withdrawnAs`).
 */
export type AutomationStudioFlowDraftStepDisposition = "kept" | "taken" | "dropped" | "exploratory";

/**
 * What a step's call names, in the bound domain's own words: the control its
 * argument names by a token, and the words it types or looks for -- the same
 * answer the chat shows (`../llm/loop-configuration.ts`, `describeCall`).
 */
export type AutomationStudioFlowDraftStepWords = { target?: string; text?: string };

/**
 * The host's word that a step flipped whether the control it acted on is
 * chosen: `key` names the control, as an opaque code the host keeps for one
 * control for the whole build, and `to` says which way it went
 * (`./reversal.ts`). Core compares keys for equality and reads nothing else.
 */
export type AutomationStudioFlowDraftStepToggle = { key: string; to: "on" | "off" };

/**
 * One line a step changed on the page it stayed on, in the host's words, as
 * the call's own result showed it: a line of text that `appeared` or `went`,
 * one that now `reads` otherwise, or one whose words differ only in a number
 * that `rose` ("Cart (3)" after "Cart (2)"). Page text, screened as a
 * control's words are (`./control-words.ts`); Core reads the words for the
 * person's acts (`../flow-bootstrap/instructed-acts/act-evidence.ts`) and
 * nothing else.
 */
export type AutomationStudioFlowDraftStepChange = { words: string; how: "appeared" | "went" | "reads" | "rose" };

/**
 * One option that stood chosen on the page as a step found it, by the page's
 * own typed state (checked, selected, pressed, current, or drawn apart from
 * the like options beside it), as the host stated it on the step's own call
 * (t1023): `key` names the control, as an opaque code the host keeps for one
 * control for the whole build, and `words` are its words, screened as a
 * control's are (`./control-words.ts`). Core reads the words only to find the
 * option the person asked for (`../bootstrap/instructed-acts/standing-option.ts`).
 *
 * `at`, where the host can say it, is what finds that control again on a later
 * visit, in the host's own medium (an address and an identity, in the web's
 * case), as `ranWith` carries a step's resolved target (t1030). Opaque: Core
 * never reads it. The act step that did the person's option this way carries
 * that option, with `at`, as a precondition on the act's Flow node, which the
 * host checks before the act runs at playback
 * (`../bootstrap/instructed-acts/chosen-precondition.ts`).
 */
export type AutomationStudioFlowDraftStepChosen = { key: string; words: string; at?: JsonObject };

/**
 * One condition of a step that keeps some of the items it reads, in the host's
 * count, positionally as the step's argument lists its conditions: how many
 * items it `kept` (held of) and `rejected`, and `keptValues`, a few of the
 * values it read on the items the step kept. Values are page text, carried only
 * where the call's own evidence shows them (`./step-conditions.ts`); Core reads
 * the counts to say a condition narrowed nothing, and quotes the values beside
 * it (`../llm/condition-narrowed-nothing.ts`, t693).
 */
export type AutomationStudioFlowDraftStepCondition = { kept: number; rejected: number; keptValues: string[] };

/**
 * Why the framework's draft leaves a step out of the Flow (`./compose/`, D16; user, 2026-11-25:
 * "Drafting the flow automatically will help in many situations, as long as the model is able and
 * encouraged to edit it for more efficient flows"): `look`, it only looked; `did_not_work`, it failed
 * or changed nothing; `replaced`, a rerun took its place; `repeat`, it copies a step already in the
 * Flow; `undone`, a later press of the same control undid it, or it undid an earlier one;
 * `dead_end`, the run came back to the state it left from with nothing lasting done on the way;
 * `not_the_result`, a read that is not the result's.
 */
export type AutomationStudioFlowDraftLeftOutReason = "look" | "did_not_work" | "replaced" | "repeat" | "undone" | "dead_end" | "not_the_result";

/** The framework's word on a step where it drafts the Flow: `in`, or why it is left out (`AutomationStudioFlowDraftLeftOutReason`). */
export type AutomationStudioFlowDraftStepDrafted = "in" | AutomationStudioFlowDraftLeftOutReason;

export type AutomationStudioFlowDraftStep = {
  /** Where it is in the draft, counting from 1: what an amendment names. */
  position: number;
  /**
   * The step's own name, given when it was appended and never changed after.
   *
   * A position is what the model reads and writes, and it is renumbered the
   * moment a step is moved or withdrawn -- so anything the draft has to
   * remember *about* a step across such an edit is remembered under this
   * instead (`./routing.ts`). Absent on a step nothing appended, which is a
   * step nothing will renumber either.
   */
  id?: string;
  /** The loop iteration that decided it. */
  iteration: number;
  /** The call that ran it; absent when the loop answered the request itself. */
  callId?: string;
  /** What was done. An opaque name; Core never interprets it. */
  actionId: string;
  /**
   * The tool the call went through, when that is not `actionId` itself.
   *
   * One tool may run any number of named things -- the library of nodes a
   * build may run is one tool whose argument names the node -- and then the
   * draft's `actionId` is the node and this is the tool that ran it. An
   * amendment that asks for a step to be run again needs both: the tool to
   * call, and the name to record against what comes back.
   */
  toolId?: string;
  /**
   * The argument it was given, as the caller reported it, and the only one the
   * model is ever shown back.
   */
  input: JsonObject;
  /**
   * What the step actually ran with, when that is not what it was written with.
   *
   * The two differ whenever an argument names something by a token the caller
   * has to make real -- a handle standing for a control the model was shown --
   * and the difference matters twice. What is written down is the *resolved*
   * form, because a token is a name for something on a page as it was, and a
   * page that re-renders stops having it: a live build ran four nodes
   * successfully and had its Flow refused because the handles no longer
   * resolved. What the model is *shown* is the written form, because the
   * resolved form is the caller's own medium -- selectors, in the web's case --
   * and a domain declares keys that may never reach a model.
   *
   * Core reads neither. Both are opaque JSON carried for whoever writes the
   * step down.
   */
  ranWith?: JsonObject;
  /** Unperformed unchanged saved configuration; private correspondence is required to schedule it. */
  scheduledCandidate?: AutomationStudioFlowDraftScheduledCandidate;
  /**
   * The words of the control the step acted on, as the call's own result showed
   * them, when it acted on one (`./control-words.ts`).
   *
   * Shown beside `input` because a token names a control only while its page
   * stands: live run `run-muqiho5c-e830ce01` added a press of "Not now" as its
   * add-to-cart act, from a draft that showed the step as a handle alone. Page
   * text, bounded and screened; never a parameter of the Flow, which is written
   * from `input`, `ranWith` and `settings` alone.
   */
  control?: string;
  /**
   * The host says this step answered something that stood in front of the
   * page -- a dialog, a consent wall, a covering popup -- and was gone after
   * it, as the caller stated it on its own call.
   *
   * Such a layer is there on one visit and not the next: a site that remembers
   * the answer never shows it again. So a step that says it, does none of the
   * person's acts and says nothing else about when it runs is optional in the
   * Flow (`./sometimes-present.ts`), and playback skips it when it is absent.
   * The stored `routing` is left as it was; only the routing the Flow is
   * written from changes.
   */
  interruption?: true;
  /**
   * The host says this step's press took what was offered -- accepted an
   * offer, such as a subscription, rather than declining or closing it -- as
   * the caller stated it on its own call, from its own reading of what it
   * pressed (t1125).
   *
   * An interruption is answered through its way out, never its offer. A site
   * that remembers the offer taken does not show it again, so the test from
   * the start may find such a step missing; it is still never made optional
   * (`./sometimes-present.ts`), because a Flow that skipped it would take the
   * offer on some runs and not on others. A call that says this never also
   * answered an interruption: the parse path drops `interruption` beside it.
   */
  tookOffer?: true;
  /**
   * The host says this step flipped whether the control it acted on is chosen,
   * as the caller stated it on its own call (`./reversal.ts`).
   *
   * A press that a later press of the same control undoes is a pair that
   * changed nothing, and whole-page digests cannot show it: live run
   * `run-murwd8le-79e735a8` shipped Space Grey off and on again, kept and
   * brought in as an opener of Add to cart, with steps between them that
   * changed the page. Only the host can name the control, so it does.
   */
  toggle?: AutomationStudioFlowDraftStepToggle;
  /**
   * What the step changed on the page it stayed on, as the host stated it on
   * its own call: the lines that appeared, went, now read otherwise, or rose
   * (`AutomationStudioFlowDraftStepChange`). Absent where the host said
   * nothing -- a look, a step that moved the page, a page it could not read.
   *
   * The act a step does is read from what it did, not from the model's label
   * alone (week report W1, 23 live runs): run `run-muqiho5c-e830ce01` named its
   * add-to-cart act on "Not now", and only the press before it made the cart
   * count rise. Only a step whose effect is `mutate` carries it.
   */
  changed?: AutomationStudioFlowDraftStepChange[];
  /**
   * The options that stood chosen on the page as this step found it, as the
   * host stated it on its own call (`AutomationStudioFlowDraftStepChosen`,
   * t1023): those the page showed chosen then, and those it showed chosen on
   * an earlier look at the same page and has not shown otherwise since -- a
   * chooser closed again still holds what it showed. Only a step whose effect
   * is `mutate` carries it.
   *
   * Paid run `run-mwuxd2v9-33928ea3` was asked to add an item "for pickup";
   * the site's chooser showed Pickup chosen before any act, the add landed,
   * and the checklist still owed the pickup for 190 steps, because a choice
   * was done only by a step the model said made it. The step that does an act
   * on a page where the option stands chosen does that option too
   * (`../bootstrap/instructed-acts/standing-option.ts`).
   */
  chosen?: AutomationStudioFlowDraftStepChosen[];
  /**
   * The host's code for the list a read reads, as the caller stated it on its
   * own call: the same for the same list on the same page for the whole build.
   * Core compares codes for equality and reads nothing else. Only a step whose
   * effect is `observe` carries it.
   *
   * Two reads of one list with no step of the Flow changing anything between
   * them read the same rows, and a Flow that keeps both does one read twice:
   * live run `run-muq4oaof-464f5bce` (cause 3) kept two list reads of one
   * list. A read joining the Flow that copies a kept one is not added
   * (`./second-copy.ts`). Only the host can name the list, so it does.
   */
  reads?: string;
  /**
   * What each of a read's conditions did, as the host stated it on its own
   * call (`AutomationStudioFlowDraftStepCondition`). Only a step whose effect is
   * `observe` carries it, and only where the host counted conditions.
   *
   * Run `run-mvbr0w7e-6a01c05b`'s repair resent one condition that every row
   * met six decisions running, each refused as unchanged and told to inspect
   * the result: nothing said the condition had left out no row, or what it read
   * on the rows it kept. The refusal now says both (t693).
   */
  conditions?: AutomationStudioFlowDraftStepCondition[];
  /**
   * The id of the step this one undid or was undone by, set when Core took it
   * out of the Flow for that (`./reversal.ts`): both halves of a pair carry
   * each other's id, a lone reversal carries the id of the step it put back.
   * Kept when the model puts the step back, and then the model's decision
   * stands: Core never takes out a step that carries it again. The draft entry
   * says why the step is out (`./entry.ts`, `out`).
   */
  cancels?: string;
  /**
   * The id of the last step of the loop right before this one, set when Core
   * took this step out of the Flow because that loop already does its act
   * (`./loop-covered/`, t975): a press of Next page kept after a loop that
   * presses Next page until the list ends. Cleared when the step is put back
   * because no loop covers it any longer. The draft entry says why the step is
   * out (`./entry.ts`, `out`).
   */
  coveredBy?: string;
  /**
   * Written by the draft when it left this step out because a later paging loop over the same list
   * replaced the loop it belongs to (`./compose/superseded-loop.ts`, F5). It stays when the model keeps
   * the step, so the model's word stands and the draft does not take the step out again.
   */
  supersededLoop?: true;
  /**
   * What the call names, in the domain's words, kept when the step was
   * appended: the draft line shows it as `does` (`./entry.ts`).
   *
   * `input` names a control by a token -- `{"target":{"handle":"t1091"}}` --
   * and a token means something only on the page it was shown on, so a draft of
   * ten presses read as ten lines the model could not tell apart. Live run
   * `run-muqiojz4-04a7a8fc` named its step 10, a "×" closing a chat overlay, as
   * the act "add ... to my cart", and the Flow failed its test on that ×.
   * Absent when the caller has no words for the call, or its answer could not
   * be read.
   */
  words?: AutomationStudioFlowDraftStepWords;
  effect: AutomationStudioFlowDraftStepEffect;
  /** Whether a changing action changed anything, as the caller reported it. */
  effectApplied?: boolean;
  /** The caller's own code for the result. Core carries it and never reads it. */
  resultCode?: string;
  /** A digest of the whole state before the step, when one was taken. */
  stateBefore?: string;
  /** The same digest taken after it. */
  stateAfter?: string;
  disposition: AutomationStudioFlowDraftStepDisposition;
  /**
   * The framework's word on this step, where the framework drafts the Flow (`./compose/`, D16): `in`,
   * put in the Flow (`disposition: "kept"`), or why it is left out (`disposition: "taken"`). Written
   * only by the drafting function, which reads it back to know which steps are still its own to
   * decide: a step with it, or `taken` without it, is the framework's; any other is the model's. An
   * edit by the model that says whether the step is in the Flow (keep, drop, result, a repeat over
   * it) deletes it, and the model's word stands from then on.
   */
  drafted?: AutomationStudioFlowDraftStepDrafted;
  /**
   * The model named this read the Flow's result (the `result` edit, D16): the drafting function
   * keeps it as the result in place of its own choice. Only a step that reads carries it.
   */
  result?: true;
  /**
   * Whether a successful call of this kind is a step the result should
   * contain, as the caller reported it.
   *
   * Absent, it is read from the effect, which is the rule that held while the
   * only things a loop could do were look and change: an observation is how
   * the loop looked and a change is what it did. That rule stops being true the
   * moment the things a loop runs are the *nodes the result is made of*. A
   * list extraction changes nothing on the page and is the whole point of a
   * scraping Flow; a snapshot changes nothing and belongs in no Flow at all.
   * Neither can be told from the other by its effect, so the caller that ran
   * it says which it was, and says `false` for one that failed -- a step that
   * did not work is not a step the result may contain.
   */
  proposes?: boolean;
  /** Settings the model amended onto the step. Carried opaquely. */
  settings?: JsonObject;
  /**
   * What running this step again needs, when the caller can run it again.
   *
   * Opaque, like `input` and `ranWith`: how to put the target back the way this
   * step found it, and what it produced, so the caller can say whether a replay
   * reproduced it. Core carries both and reads neither (`./dry-run.ts`). A
   * draft whose proposed steps all carry it is a draft that must replay clean
   * before it may be proposed; one that does not is simply not replayed.
   */
  replay?: AutomationStudioFlowDraftStepReplay;
  /**
   * How this step answered the last time the draft was replayed.
   *
   * Written by the loop, not by the caller, and kept on the step so the record
   * of what the Flow did when it was run as a Flow travels with the step it is
   * about -- the draft the model is shown reads it, and so does anyone reading
   * the steps afterwards.
   *
   * It is about the step as the test ran it: after the steps before it then,
   * with the argument it had then. So a repeat taken off clears it on every
   * step from that step on (`./amendment/apply.ts`), and a checked rerun that gives
   * the step a new argument clears it (`../llm/node-tools/rerun-check.ts`):
   * absent, the step has not been tested as it now stands (live run
   * `run-musq0b1m-0472cfa0`, Cause 6).
   */
  replayed?: AutomationStudioFlowDraftReplayOutcome;
  /**
   * What this step says about when it runs, when it is not simply the next
   * thing that happens (`./routing.ts`).
   *
   * Absent, the step is unconditional, which is every step until the model says
   * otherwise. Present, it names other steps of this draft by their ids and the
   * assembler derives the nodes, ports and edges that make it true -- the model
   * states the relation and never the graph.
   */
  routing?: AutomationStudioFlowDraftStepRouting;
  /**
   * The instructed acts (`a1`, `a2` ...) the model says this step does, written
   * when it added the step or later. Core's ids for acts it showed the model
   * beside the draft (`../flow-bootstrap/instructed-acts/checklist.ts`); the
   * completion check reads them as the model's claims, so an authored step that
   * says which act it does needs no claim written again at the end.
   */
  acts?: string[];
  /**
   * The places on the route the person named (`r1`, `r2` ... in the route's
   * order) the model says this step is on: reaching one, or on the way to it
   * (D phase 2, `./route-places/`). A statement about the plan, never proof the
   * step went there. Unlike `acts`, many steps may be on one place; the newest
   * `place` for a step replaces its own and touches no other step's.
   */
  places?: string[];
  /**
   * The id of the step whose place in the Flow this one took when it was rerun
   * (`../llm/evidence-loop/rerun-replacement.ts`), or of the step that one stood
   * for: the start of the chain. A step carried from an earlier Flow (`f<n>`,
   * `../llm/node-tools/draft-from-flow.ts`) must run in the build before the
   * Flow can be tested whole (t244, user 2026-10-02), and the rerun that runs it
   * is a new step with an id of its own; this is how the written Flow still
   * knows it is that node, and keeps its id.
   */
  standsFor?: string;
  /**
   * The id of the rerun that took this step's place, on the attempt it
   * replaced (`../llm/evidence-loop/rerun-replacement.ts`). Set only where the
   * model authors the draft, where the attempt stays listed at the end of the
   * draft as the receipt of what was replaced. The draft entry shows it as
   * replaced by that step's number, without the argument it ran with
   * (`./entry.ts`), and an amendment or rerun naming it is refused naming that
   * step (`./amendment/replaced-attempt.ts`, `../llm/evidence-loop/rerun-request.ts`):
   * live run `run-musp474o-e0ed7432` was shown its withdrawn listing with the
   * old where as an ordinary step 7 and reran it three times with the where its
   * rerun at step 6 already held. A rerun later replaced in turn carries one
   * too, so the chain ends at the step standing now.
   */
  replacedBy?: string;
  /**
   * What state routing recorded on the Flow node a carried step stands for
   * (`metadata.routeSignatures`: the pages it ran between, and what it did,
   * as the build signed them), carried unread from the re-seed to whatever
   * writes the Flow, and onto a rerun that took its place. Read only where a
   * step's own run recorded none, so a re-authored Flow keeps state routing for
   * a node whose fresh signatures could not be taken.
   */
  routeSignatures?: JsonObject;
  /**
   * The pace the Flow node a carried step stands for was authored with
   * (`metadata.paceMs`: the least time, in whole milliseconds, between two
   * starts of that node in one run), carried from the re-seed onto the plan
   * node the step becomes (t378). Without it a repaired Flow lost the pace a
   * trial had learned and ran the node unpaced again.
   */
  paceMs?: number;
  /**
   * The step was written, not run (`core.run_node` with `write: true`, design
   * t252): the domain checked its node and parameters, froze what it names and
   * performed nothing. Set only when the domain answered that it wrote it, so a
   * domain that ignored the request and acted leaves an ordinary step that ran,
   * never a false "written". A written step is proposable whatever
   * `effectApplied` says -- it changed nothing by construction -- and carries
   * `ranWith` and `replay`, so the test runs it like any step.
   */
  written?: true;
  /** A replacement configuration checked by the host, never performed by this check. */
  checkedCandidate?: { callId: string; code: string };
  /**
   * The original performed configuration, retained privately when a lasting
   * step is replaced by a checked candidate. Its proof belongs to that input,
   * never to the candidate. The lasting guard survives further retargets.
   */
  priorExecution?: Omit<AutomationStudioFlowDraftStep, "priorExecution" | "checkedCandidate"> & { lasting: true };
  /**
   * Where the rerun that ran this step found the target
   * (`../llm/node-tools/step-place.ts`, t443): `put_back` to its start page,
   * with the ids of the steps before it done again there first (`redone`, in
   * order) and, when the walk back stopped at a step that recorded no start
   * page, that step's position (`unknownBefore`); `already_there`, on the page
   * in the state the step it replaced found it; `start_page_unknown`, wherever
   * the last call left it; `forward_run`, where the page stood, for a caller
   * that puts no page back (answer-first, plan D1), though its step started on
   * another page, with no step before it done again. Absent on a step the loop
   * ran as an ordinary call. The judge of a build's test reads it for a lasting
   * step's landing (`../result-verification/build-test/summary.ts`).
   */
  rerunPlace?: { kind: "put_back"; redone: string[]; unknownBefore?: number } | { kind: "already_there" } | { kind: "start_page_unknown" } | { kind: "forward_run" };
  /**
   * The argument the step first ran with, kept when `bind` lifted a value of it
   * into a binding (`./amendment/bind.ts`): the evidence that the step worked with
   * that value. Never set on a written step, which never ran with one, and
   * never replaced by a later `bind`. Carried, never run.
   */
  instance?: JsonObject;
};

/**
 * Whether a step is one the draft proposes.
 *
 * Two conditions. The step has to be one of the kind a result is made of, and
 * to have worked: the caller says so on `proposes`, and where it said nothing
 * the older rule stands -- it changed something, and the change applied. And
 * the model has to have left it alone, because `dropped` and `exploratory` are
 * exactly the two ways it says otherwise.
 */
export function automationStudioFlowDraftStepIsProposed(step: AutomationStudioFlowDraftStep): boolean {
  return step.disposition === "kept" && automationStudioFlowDraftStepIsProposable(step);
}

/**
 * Whether a step is one the result could contain, before the model's own
 * amendments are consulted.
 *
 * A step the model withdrew is still in the draft it is shown, with
 * `inResult: false` beside it rather than silently gone. A step that only
 * looked, or that failed, is never one of these: neither is a thing the model
 * could put in the Flow by changing its mind about it. A written step did not
 * fail: it was never performed (`written`).
 */
export function automationStudioFlowDraftStepIsProposable(step: AutomationStudioFlowDraftStep): boolean {
  // A written step did nothing by construction, so "changed nothing" is not a failure of it.
  return automationStudioFlowDraftStepIsAction(step) && (step.written === true || step.checkedCandidate !== undefined || step.effectApplied !== false);
}

/**
 * Whether a step is one of the kind a result is made of, whether or not this
 * attempt worked.
 *
 * This is what the draft lists as its steps, because the receipt is what makes
 * the draft checkable: a reader can see that the loop pressed six controls, that
 * one of them failed and one was withdrawn, and that the other four are what the
 * result contains. A list with the other two silently absent is a claim nobody
 * can audit. A step that only looked is not of that kind at all: it is listed
 * as a look only so its number shows (`./entry.ts`), and no amendment puts it in
 * the Flow (`./amendment/`).
 */
export function automationStudioFlowDraftStepIsAction(step: AutomationStudioFlowDraftStep): boolean {
  return step.proposes ?? step.effect === "mutate";
}
