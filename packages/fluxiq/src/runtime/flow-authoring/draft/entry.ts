// The draft as one evidence entry, always shown whole.
//
// The draft is not an evidence record: it is the model's own list of what it
// did, placed beside the evidence the way the budget entry is, so however long
// the exploration runs, the list of what it did is in front of the model when
// it writes the result.
//
// **One field here is page content: `control`.** Every other field is Core's
// own bookkeeping, the argument the model itself wrote when it asked for the
// action, or -- as `does` -- the bound domain's own wording of that call
// (`./step.ts`, `words`): the name of the control a handle stood for and the
// words the call typed or looked for, made from names the model was already
// shown when it chose the call. `control` is the words of the control a step
// acted on, which the call's own result had already shown the model, screened
// and bounded on the way in (`./control-words.ts`). Both answer one defect: a
// handle alone let live runs `run-muqiho5c-e830ce01` and `run-muqiojz4-04a7a8fc`
// take a press of "Not now" or a "×" for Add to cart. They name the same
// control, so a line shows `control` only when the domain gave no `does`.
//
// Every step is listed, with the argument it ran with, and the guidance is
// told in full -- a look too, as `disposition: look`. A look holds a step
// number like any other step, because a position is an index into the whole
// draft (`./step.ts`), so a draft that hid its looks showed the model numbers
// with gaps it could not see across: live run `run-mup2i28c-6c7fc209` was shown
// steps 2, 3 and 4 -- 1 and 5 were looks -- and its `5 add a2` landed on the
// look after them. The entry is built afresh for every decision from the draft
// as it then stands (`../llm/decision-context/shown.ts`), so listing every step
// is what makes it change after every call, a look included.
// There used to be a ladder here that shrank the entry to a byte
// budget -- packed rows, shorter guidance, arguments over 512 bytes replaced
// by a marker, arguments withheld oldest first, and finally the oldest steps
// counted instead of listed. It is gone (2026-09-30): the only bound on a
// request is the model's context window, enforced loudly before the request
// is sent, and nothing is trimmed to fit (`../llm/context-window.ts`).
//
// **Written steps and bindings (t252).** A step may be written rather than run
// (`written: true`, `./step.ts`), and its parameters may carry bindings. The
// draft stores a binding as the executor's state binding and shows it back in
// the form the model writes (`./binding-render.ts`), so the model reads one
// vocabulary; the Flow inputs those bindings declare are listed once for the
// draft (`inputs`, `./flow-inputs.ts`).
//
// **The attempt a rerun replaced is shown as replaced, not as a step to fix.**
// It stays listed at the end of the draft as the receipt of what was replaced
// (`../llm/evidence-loop/rerun-replacement.ts`), and it used to be listed with
// the argument it ran with, like any other step. Live run
// `run-musp474o-e0ed7432` read its withdrawn listing, old where and all, as
// step 7 and reran it three times with the where its rerun at step 6 already
// held. Its line now says only which step it was, its action, and
// `replacedBy`: the number of the step standing in its place now.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { automationStudioFlowDraftReplacingStep, automationStudioFlowDraftStepLandedOut } from "./amendment/index.ts";
import { automationStudioFlowDraftRenderBindings } from "./binding-render.ts";
import { automationStudioFlowDraftBindablePaths } from "./bindable/index.ts";
import { automationStudioFlowDraftInputs } from "./flow-inputs.ts";
import type { AutomationStudioFlowDraftStep } from "./step.ts";
import { automationStudioFlowDraftStepIsAction, automationStudioFlowDraftStepIsProposed } from "./step.ts";
import type { AutomationStudioFlowDraftStepRouting } from "./routing.ts";
import type { AutomationStudioFlowDraftRoute } from "./route-places/index.ts";
import { automationStudioFlowDraftRepeatIsWhile, automationStudioFlowDraftStepById, automationStudioFlowDraftStepId } from "./routing.ts";
import { automationStudioFlowDraftReplayOutcomeWord } from "./verify-only.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewAllowance, type ModelViewAllowance } from "../../model-presentation/index.ts";

// The sentence about a replaced attempt is said only where one is listed, like
// the checked candidate's, so a draft that has none pays nothing for it.

/** The entry the draft is shown under. */
export const AUTOMATION_STUDIO_FLOW_DRAFT_TOOL_ID = "core.flow_draft";

const DRAFT_CODE = "llm_evidence_loop.draft";

// The draft's telling (user, 2026-11-25: the framework drafts the Flow and the model edits it,
// `./amendment/edits/`): Core drafts the Flow from the calls that worked and the model only edits
// it, so what it is told is the draft's own rules and the seven edits, and nothing about adding.
// The two loop shapes are said in full, as the authored telling said them before t1037 deleted it:
// live run 37 (`run-muq5v4zg-39182b58`) put a repeat on its listing when told the shape loosely, and
// repetitive work done by hand to every item is what a loop exists to replace.
const FRAMEWORK_INSTRUCTION ="Core drafts the Flow from the calls that worked, in the order they ran, leaving out looks, failures, repeats, undone presses and dead ends: each line left out says why under out. Make it lean with amend_draft: repeat for steps done again for each item or page, bind for typed values that change between runs, result for the read that holds the answer, drop for waste, keep to put back a step that was left out, rerun to do a step again in its place with a corrected argument (a step that failed is repaired so, then checked by running the Flow from it). A step joins the Flow by running it. What did something lasting is never done again for a draft edit. Repetitive work is a loop, never done by hand to every item. One act to every item of a list: read the list with a where keeping only the items to act on, do the act to one item it kept with that row's own control, then {\"step\": <the act>, \"change\": \"repeat\", \"over\": <the read>}; never act yourself on items the read left out. A list that continues: read it, move it on once, then {\"step\": <the read>, \"change\": \"repeat\", \"while\": <the step that moves it on>}. The Flow is tested whole from its start.";

/** The part of a draft's instruction every entry of a loop says alike, which the wire sends once in the head (`../../llm/provider-task/draft-guide.ts`). */
export const AUTOMATION_STUDIO_FLOW_DRAFT_GUIDES: readonly string[] = Object.freeze([FRAMEWORK_INSTRUCTION]);

/** Said only where a step in the Flow lists what it offers bind (`shownBindable`). */
const BINDABLE_INSTRUCTION = " bindable, beside a step, lists the only values of its input it ran with as shown, the only ones bind can lift on it; a step without bindable ran with all of them.";

/**
 * Said only where the draft shows a route the person named (`shownRoute`), in
 * the grammar the model sends: `place` on the call that runs the step, or on an
 * amend_draft `keep` (`./amendment/edits/schema.ts`). The completion holds
 * the Flow to it (`./route-places/coverage.ts`).
 */
const NAMED_ROUTE_INSTRUCTION = " route is the way the person named to go, in their words, and its places give each place on it an id, r1 first: the Flow goes through every place on it in order, and its first step never goes deeper than r1. Say which steps are on each with place, on the call that runs a step or on amend_draft keep: \"r1\", \"r1,r2\" for a step on two, none to clear it. Completion is refused while a place has no step in the Flow on it, or while the places are reached out of order.";

/** Said only where the draft shows that the person named no route (`shownRoute`). */
const OPEN_ROUTE_INSTRUCTION = " route \"open\": the person named no route to follow, so the Flow's first step may go straight to where the work begins.";

/** Said only where the draft lists the attempt a rerun replaced (header). */
const REPLACED_INSTRUCTION = " A step showing replacedBy is the attempt a rerun replaced, listed only as the record of it: nothing changes it, so amend or rerun the step replacedBy names.";

/** Said only where the draft shows a step that did something lasting and is out of the Flow (`./amendment/landed-out.ts`). */
const LANDED_INSTRUCTION = " A step showing landed did something lasting that took effect, and it is not in the Flow. Leaving it out undoes nothing: what it did still stands and stays on the task's record, so it is not done again for this. The Flow is what runs next time: unless another step of the Flow does the same, a later run will not do it, and an act that only this step named shows as not done for that reason alone. If the Flow should do it, put the step back with amend_draft keep, naming its act: that runs nothing. If it should not have been done, leave it out and say so in your answer.";

/**
 * The draft as one entry, or nothing when the draft holds no step a result
 * could be made of and no acts checklist. Every step is listed with its
 * argument, at the number an amendment names it by.
 */
export function automationStudioFlowDraftEntry(input: {
  steps: readonly AutomationStudioFlowDraftStep[];
  /** The acts checklist, carried whole on every entry. */
  acts?: JsonValue | undefined;
  /** The route the person named, or that they named none, once the build's read of it has settled (`./route-places/route.ts`). */
  route?: AutomationStudioFlowDraftRoute | undefined;
}): { callId: string; toolId: string; value: JsonValue } | undefined {
  // Every step, whether or not it is in the result: an extraction changes
  // nothing on the page and is the whole point of a scraping Flow, so "did it
  // mutate" is not the question. A step the model withdrew stays listed,
  // because the receipt is what makes the draft checkable -- `inResult` on
  // each line says which way it went -- and a look stays listed so every
  // number an amendment can name is one the model was shown (header).
  const listed = input.steps;
  const acts = input.acts;
  const inputs = automationStudioFlowDraftInputs(listed).inputs;
  // No step yet, and still a checklist: the model is shown what it is to do
  // from the first decision. Looks alone and no checklist are still nothing
  // to show: nothing in them is an edit the model could make.
  if (!listed.some(automationStudioFlowDraftStepIsAction) && acts === undefined) return undefined;
  // The words the draft shows for its steps (`does`, `control`) draw in order on one allowance for the whole section, whatever the request's other sections spend.
  const words: WordsDraw = { allowance: modelViewAllowance(), leftOut: 0 };
  const steps = listed.map((step) => stepLine(step, listed, words));
  const route = input.route;
  const value: JsonObject = {
    code: DRAFT_CODE,
    ...(acts === undefined ? {} : { acts }),
    // Nothing until the build's read of the route has settled, so a build
    // whose read never ran pays nothing for it (D phase 2).
    ...(route ? { route: shownRoute(route) } : {}),
    steps,
    // Once the allowance is spent, the words of later steps are left out whole, and this says how many, once.
    ...(words.leftOut ? { wordsLeftOutSaid: `The words of ${words.leftOut} steps did not fit the allowance for this view (an estimated ${MODEL_VIEW_ALLOWANCE_TOKENS} tokens) and are left out.` } : {}),
    // The Flow's inputs, declared by the bindings its steps carry (`./flow-inputs.ts`).
    ...(inputs.length ? { inputs: inputs.map((entry) => ({ name: entry.name, test: entry.test, steps: entry.steps })) } : {}),
    instruction: FRAMEWORK_INSTRUCTION
      + (steps.some((line) => Object.hasOwn(line, "bindable")) ? BINDABLE_INSTRUCTION : "")
      + (route === undefined ? "" : route.state === "named" ? NAMED_ROUTE_INSTRUCTION : OPEN_ROUTE_INSTRUCTION)
      + (listed.some((step) => automationStudioFlowDraftReplacingStep(listed, step) !== undefined) ? REPLACED_INSTRUCTION : "")
      + (steps.some((line) => Object.hasOwn(line, "landed")) ? LANDED_INSTRUCTION : "")
      + (listed.some((step) => step.checkedCandidate) ? " A checkedCandidate is an exception to the recorded runs: its current configuration was checked, not performed; its act claims are intentions. priorExecution identifies the original configuration that performed the earlier effect, not this candidate. A verified/present test of a candidate establishes the check's result, never execution of its effect." : "")
  };
  return { callId: AUTOMATION_STUDIO_FLOW_DRAFT_TOOL_ID, toolId: AUTOMATION_STUDIO_FLOW_DRAFT_TOOL_ID, value };
}

/**
 * The route as the draft shows it: the person's words for it, each place on it
 * under the id `place` names it by (`r1` is `places[0]`), or `open` where they
 * named none (`./route-places/route.ts`).
 */
function shownRoute(route: AutomationStudioFlowDraftRoute): JsonValue {
  if (route.state === "open") return "open";
  return { named: route.quote, places: Object.fromEntries(route.places.map((words, index) => [`r${index + 1}`, words])) };
}

/**
 * What a step in the Flow offers bind (`./bindable/paths.ts`), only where its
 * input shows a value it did not run with as shown: there the input misleads,
 * and nowhere else does the list say more than the input. Live run B7 (t262)
 * bound a click's shown `target` five times; the click ran with a resolved
 * selector and element, which are private and never named here. Such a press
 * shows an empty list, and a step that ran as shown pays nothing.
 */
function shownBindable(step: AutomationStudioFlowDraftStep): string[] | undefined {
  const offered = automationStudioFlowDraftBindablePaths(step);
  return offered.length === automationStudioFlowDraftBindablePaths({ input: step.input }).length ? undefined : offered;
}

function stepLine(step: AutomationStudioFlowDraftStep, all: readonly AutomationStudioFlowDraftStep[], words: WordsDraw): JsonObject {
  // Stable call bookkeeping only; a check or prior execution never supplies this step's identity.
  const call = Object.hasOwn(step, "callId") && typeof step.callId === "string" && step.callId ? { callId: step.callId } : {};
  // The attempt a rerun replaced: which step stands in its place now, and not the argument it ran with (header).
  const replacing = automationStudioFlowDraftReplacingStep(all, step);
  if (replacing) return { step: step.position, actionId: step.actionId, replacedBy: replacing.position, inResult: false, ...call };
  const bindable = automationStudioFlowDraftStepIsProposed(step) ? shownBindable(step) : undefined;
  return {
    step: step.position,
    actionId: step.actionId,
    // A stored binding is shown as the form the model writes (`./binding-render.ts`):
    // an earlier step's output at the position that step holds now, or null once it is gone.
    input: automationStudioFlowDraftRenderBindings(step.input, all),
    // Written, not run: checked and frozen by the domain, nothing performed (`./step.ts`).
    ...(step.written ? { written: true } : {}),
    ...(step.checkedCandidate ? { checkedCandidate: { ...step.checkedCandidate, performed: false }, actEvidence: "intended" } : {}),
    // Only provenance identity is model-facing; private resolved parameters
    // and state/output evidence of the old execution stay on the internal record.
    ...(step.priorExecution ? { priorExecution: { ...(step.priorExecution.callId ? { callId: step.priorExecution.callId } : {}), performed: true, configuration: "original" } } : {}),
    // What the call named, in the domain's words: the control a handle in
    // `input` stood for, and the words typed or looked for (`./step.ts`,
    // `words`). A handle is a name for a control on one page, so without this
    // every press read alike and run `run-muqiojz4-04a7a8fc` named a "×" as
    // its add-to-cart act.
    ...(step.words ? shownWords(step.words, words) : {}),
    // The same control in the words the call's own result showed, only when the
    // domain gave no `does` for it: the two name one control (header).
    ...(step.control && !step.words ? shownControl(step.control, words) : {}),
    ...(bindable ? { bindable } : {}),
    ...(step.resultCode ? { resultCode: step.resultCode } : {}),
    changed: step.effectApplied === undefined ? "unknown" : step.effectApplied ? "yes" : "no",
    disposition: shownDisposition(step),
    inResult: automationStudioFlowDraftStepIsProposed(step),
    // It did something lasting and is out of the Flow (`./amendment/landed-out.ts`): shown on such a step alone, and gone once it is put back.
    ...(automationStudioFlowDraftStepLandedOut(step) ? { landed: true } : {}),
    // Why Core took the step out (`./reversal.ts`): shown only on such a step,
    // so no other draft pays for it, and gone once the model puts it back.
    ...(step.cancels !== undefined && step.disposition !== "kept" ? { out: takenOutLine(step, all) } : {}),
    // Why Core took the step out because a loop already does its act (`./loop-covered/`, t975).
    ...(step.coveredBy !== undefined && step.disposition !== "kept" && step.cancels === undefined ? { out: coveredLine(step, all) } : {}),
    // Why the framework left the step out of the Flow it drafted, where nothing above said (`./step.ts`, `drafted`).
    ...(step.drafted !== undefined && step.drafted !== "in" && step.disposition !== "kept" && step.cancels === undefined && step.coveredBy === undefined ? { out: step.drafted } : {}),
    // The act the step says it does, under the word the amendment took. Not
    // shown until live run 36, whose model could not see that its listing on
    // step 11 named a1 and spent 24 decisions naming a1 on the Confirm.
    ...(step.acts?.length ? { act: step.acts.join(", ") } : {}),
    // The places on the named route the step says it is on, in the form
    // `place` took them (`./route-places/set.ts`), so a claim the model made
    // is one it can see and correct.
    ...(step.places?.length ? { place: step.places.join(",") } : {}),
    // How it answered the last time the draft was run as a Flow. It sits on
    // the step rather than only in the refusal that reported it, because a
    // refusal is one entry a newer refusal supersedes and the draft is the one
    // thing always in front of the model (`./dry-run.ts`). It is deliberately not
    // explained in the instruction above: the word only appears once a replay
    // has happened, and the refusal that put it there explains itself in full.
    // Spending two hundred bytes of every draft entry on a sentence about a
    // check that usually passes would cost the entry steps it has to list.
    // A step that was only checked reads `verified` or `present`, never
    // `replayed` (`./verify-only.ts`): the model must not believe it was done again.
    ...(step.replayed ? { replayed: automationStudioFlowDraftReplayOutcomeWord(step.replayed) } : {}),
    // How many times the test ran a repeated step, once per row, when its replay says.
    ...passesOf(step),
    // What the step says about when it runs, in the step numbers the model
    // reads rather than the ids the draft keeps (`./routing.ts`). It is shown
    // back for the same reason the disposition is: an edit the model made and
    // cannot see is one it makes again. Like `replayed`, it is deliberately not
    // explained in the instruction above -- the grammar is in the amendment
    // schema, which every decision that may amend already carries, and a
    // sentence here would be paid for on every request by every build,
    // including the ones whose Flow is a straight line.
    ...(step.routing ? { runs: routingLine(step.routing, all) } : {}),
    ...(step.settings ? { settings: step.settings } : {}),
    ...call
  };
}

/** What the draft section's words draw on: its one allowance, and how many steps' words it left out whole once spent. */
type WordsDraw = { allowance: ModelViewAllowance; leftOut: number };

/** A step's `does` as the section's allowance lets the model see it: whole while it lasts, then left out (counted in `draw`). */
function shownWords(stepWords: NonNullable<AutomationStudioFlowDraftStep["words"]>, draw: WordsDraw): JsonObject {
  if (draw.allowance.left <= 0) {
    draw.leftOut += 1;
    return {};
  }
  const { allowance } = draw;
  return { does: { ...(stepWords.target === undefined ? {} : { target: allowance.text(stepWords.target) }), ...(stepWords.text === undefined ? {} : { text: allowance.text(stepWords.text) }) } };
}

/** A step's `control` as the section's allowance lets the model see it, as `shownWords` does. */
function shownControl(control: string, draw: WordsDraw): JsonObject {
  if (draw.allowance.left <= 0) {
    draw.leftOut += 1;
    return {};
  }
  return { control: draw.allowance.text(control) };
}

/**
 * What the model is told a step's disposition is.
 *
 * A step that did not work is out of the Flow whatever the model calls it, and
 * listing it as `kept` -- which is what it is, since nobody withdrew it -- read
 * as a step still to be dealt with. Every hard live build of 2026-09-28 spent
 * decisions dropping or "keeping" refused presses, and the draft's own
 * instruction said every listed step had worked. Only what is shown changes:
 * the step keeps its disposition, and no amendment but `rerun` touches it
 * (`./amendment/`).
 */
function shownDisposition(step: AutomationStudioFlowDraftStep): string {
  // A written step changed nothing by construction: it was never performed.
  if (step.written !== true && step.checkedCandidate === undefined && step.effectApplied === false && (step.effect === "mutate" || automationStudioFlowDraftStepIsAction(step))) return "did_not_work";
  // Not of the kind a Flow is made of: listed only so its number shows, and
  // no amendment puts it in the Flow (`./amendment/`).
  return automationStudioFlowDraftStepIsAction(step) ? step.disposition : "look";
}

/** One routing statement in the words and the numbers an amendment took. */
function routingLine(routing: AutomationStudioFlowDraftStepRouting, all: readonly AutomationStudioFlowDraftStep[]): string {
  const at = (id: string): string => {
    const step = automationStudioFlowDraftStepById(all, id);
    return step ? String(step.position) : "a step no longer in the draft";
  };
  if (routing.kind === "optional") return "optional: the Flow carries on when this fails";
  if (routing.kind === "only_if") return `only if step ${at(routing.check)} succeeded`;
  if (routing.kind === "on_failed") return `on failure, step ${at(routing.to)} runs instead`;
  if (automationStudioFlowDraftRepeatIsWhile(routing)) return `repeats through step ${at(routing.through)} while it succeeds${routing.most === undefined ? "" : `, at most ${routing.most} passes`}`;
  return `repeats through step ${at(routing.through)}, over step ${at(routing.over)}${routing.most === undefined ? "" : `, on its first ${routing.most} ${routing.most === 1 ? "row" : "rows"}`}`;
}

/**
 * Why Core took a step out of the Flow (`./reversal.ts`), in the step numbers
 * the model reads: the step it undid or was undone by, the state the control
 * was in before the first of them -- the state the Flow needs, since the pair
 * changed nothing -- and so where an act about that control belongs.
 *
 * Live run `run-musp8nz1-dbd3905a` added Space Grey off and Space Grey on,
 * both for `a1.colour`, with the colour already chosen when the page arrived:
 * the model had to be told that the act was done before either press, and that
 * pressing the control again undoes it.
 */
function takenOutLine(step: AutomationStudioFlowDraftStep, all: readonly AutomationStudioFlowDraftStep[]): string {
  const partner = automationStudioFlowDraftStepById(all, step.cancels!);
  if (!partner) return "taken out by Core: it pressed back a control a step no longer in the draft pressed, so it changed nothing the Flow needs";
  const first = partner.position < step.position ? partner : step;
  const later = first === step ? partner : step;
  // Two states: before the first press, the control was where the later one put it back.
  const before = later.toggle?.to === "off" ? "not chosen" : "chosen";
  const state = `The control was already ${before} before step ${first.position}, the state the Flow needs: an act about it belongs on the step after which the page first showed it chosen, and pressing it again would undo that state.`;
  const paired = partner.cancels === automationStudioFlowDraftStepId(step);
  if (!paired) return `taken out by Core: it pressed back the control step ${partner.position} pressed, and step ${partner.position} is not in the Flow, so in the Flow it would flip the control the wrong way. ${state} Add it back only if the Flow needs the control the other way.`;
  const why = step === first
    ? `step ${later.position} pressed the same control back, so the two together changed nothing.`
    : `it pressed back the control step ${first.position} pressed, so the two together changed nothing.`;
  return `taken out by Core: ${why} ${state} Add both back only if a step between them needs the control the other way.`;
}

/**
 * Why Core took a step out because the loop right before it already does its
 * act (`./loop-covered/`, t975), in the step numbers the model reads.
 */
function coveredLine(step: AutomationStudioFlowDraftStep, all: readonly AutomationStudioFlowDraftStep[]): string {
  const last = automationStudioFlowDraftStepById(all, step.coveredBy!);
  const at = last ? `step ${last.position}` : "a step no longer in the draft";
  return `taken out by Core: the loop ending at ${at} already does this step's act on every pass until there is nothing more, so after the loop it could only find nothing more to do. It comes back by itself if that loop goes.`;
}

/**
 * `passes`, when the step's last replay carries it: the number of rows the
 * test ran a repeated step for. Read by its shape, because the test that
 * writes it runs a loop as a loop (design t252, D6) and is the one place
 * that knows; a list of passes is counted.
 */
function passesOf(step: AutomationStudioFlowDraftStep): JsonObject {
  const passes = (step.replayed as { passes?: unknown } | undefined)?.passes;
  if (typeof passes === "number" && Number.isSafeInteger(passes) && passes >= 0) return { passes };
  if (Array.isArray(passes)) return { passes: passes.length };
  return {};
}
