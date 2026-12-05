// When a request may be made again.
//
// The loop refuses to run the same request twice over an unchanged world: it
// answers the repeat from the result it already holds, and a run of steps that
// give it nothing new ends it. That guard is what stops a build spinning, and
// it needs one idea to be got right -- what "unchanged" means.
//
// **Two counters, because two different questions are being asked.**
//
//   - `mutationEpoch` moves when an action **applied**. It is what makes a
//     repeated *action* a repeat: pressing the same control again with nothing
//     whatever having happened in between is the no-progress guard's whole job,
//     and it stays exactly as strict as it was.
//
//   - `attemptEpoch` moves whenever an action **ran at all**, applied or not.
//     It is what makes a repeated *look* a repeat.
//
// **Why a refused action counts as something having happened.** A refusal is
// the domain declining to act, and two things follow. The state may not be what
// it was -- a great many refusals are the domain saying the thing it was asked
// to act on is not there any more, which is a statement about the state having
// moved, not about it having held still. And the model has learned something it
// did not know, so looking again is the sensible answer to it rather than a
// repetition of an earlier look.
//
// Before this distinction existed, both were wrong at once. A refused action
// left `mutationEpoch` where it was, so the observation the model would have
// used to recover was withheld as "already observed"; asking for it anyway
// counted as a step without progress; and three of those ended the build
// `repeat_without_progress`, which was one of the live campaign's largest
// single failure causes. A worker improving the detail in rejection messages
// measured its own improvement being defeated by exactly this: two of its three
// live builds still ended that way.
//
// The loop's own duplicate check remains underneath both, so a look repeated
// word for word with nothing having happened is still answered rather than run.
//
// **A refused action is answered from memory only until the next call runs.**
// A refusal can name a precondition a look satisfies: a trial refused until a
// list was read (live run office r2, `run-mvfq94ff-c8c21493`). A look moves
// neither counter, so the identical retry after it carried the refused call's
// signature and was answered `llm_evidence_loop.already_answered` seven times;
// the precondition could never be re-checked. So an action that applied nothing
// and answered `ok: false` keeps its signature answered only until another call
// runs, a look included (`./refused-action-retest.ts`). With nothing between,
// the identical retry is still answered from memory. The no-progress guard
// (`automationStudioLlmEvidenceNothingHappened`, below) is what bounds a
// refuse, look, refuse loop: each refusal is a step without progress.

import type { JsonObject } from "../../core/index.ts";
import type { AutomationStudioLlmEvidenceTool } from "./evidence-loop.ts";

/**
 * What a request is, for the purpose of telling a repeat from a new question:
 * the tool, what it was asked, and the state of the world it was asked in.
 *
 * An action is keyed on what has changed and a look on what has happened, which
 * is the whole of the distinction this module exists for.
 */
export function automationStudioLlmEvidenceRequestSignature(input: {
  tool: AutomationStudioLlmEvidenceTool;
  mutationEpoch: number;
  attemptEpoch: number;
  input: JsonObject;
}): string {
  // A tool whose calls say for themselves what they did cannot be keyed on
  // what has *changed*, because whether this call will change anything is not
  // known until it has run. It is keyed on what has *happened*, which is the
  // looser of the two: a look repeated after a failed action is a new question,
  // and an action repeated after one is a retry, which is also a new question.
  const epoch = input.tool.perCallEffect === true ? input.attemptEpoch
    : input.tool.effect === "mutate" ? input.mutationEpoch : input.attemptEpoch;
  return canonicalJson([epoch, input.tool.toolId, input.input]);
}

/**
 * Whether an observation must wait for something to happen before it may be
 * made again: one whose domain declared `repeatPolicy: "after_mutation"`.
 *
 * The loop keeps such tools in its fixed offered tool list from decision 1 so
 * the provider prompt-cache prefix never shifts mid-run, and uses this check
 * only at call admission to refuse a repeat before an action has run
 * (`./evidence-loop.ts`, t1153).
 *
 * **A tool's opening look is not such a policy (t1147).** The opening is Core's
 * own call of the tool with an input only Core sends (`initialObservation`),
 * and its answer is filed as that request's answer, so the identical request is
 * already answered from memory by the duplicate-request check. Every call the
 * model makes of the tool asks something the opening did not: an environment's
 * `core.show_more` names a range of a collapsed run, which the opening never
 * shows. Reading the opening as "not again until an action has run" withheld the
 * tool from every decision before the first act, so the model could not open a
 * collapsed list it had just been shown; and since the tools head every provider
 * request, the offer changing at the next decision discarded the whole prompt
 * cache the first had written (live, 2026-12-04: the second decision of each
 * explored task read none of the first's 16,000 cached tokens and wrote 17,000).
 *
 * `mutable` is why this reads the whole offered list rather than one tool. The
 * rule only ever meant "not again until something happens", and where nothing
 * offered can do anything it means "never again" -- so a repair whose policy
 * withheld every mutating option looked once, for free, before it was asked
 * anything, and could not look a second time. That is not a gate the domain
 * asked for; it is a gate that appeared because a different gate closed. The
 * harness-option registry already drops an explicit `repeatPolicy` for exactly
 * this reason. With no action reachable the loop's own duplicate-request check
 * is what bounds repeating: the same tool with the same input is still refused,
 * so looking again has to ask something new.
 */
export function automationStudioLlmEvidenceLookNeedsAttempt(tool: AutomationStudioLlmEvidenceTool, mutable: boolean): boolean {
  // Only an observation waits. A tool that can act is not a look, and one whose
  // calls declare their own effect is not one either -- withholding it until
  // something has happened would shut the only way anything can happen, which
  // is exactly what it did the first time the library became one tool.
  if (tool.effect === "mutate" || tool.perCallEffect === true) return false;
  return mutable && tool.repeatPolicy === "after_mutation";
}

/**
 * Whether a call that came back looked at nothing: an observation the domain
 * refused.
 *
 * **This is the case the two counters above did not cover.** The header says a
 * look repeated after *another* action failed is a new question. A look that
 * failed by itself is the same kind of new question and was treated as the
 * opposite: the loop registers a request as answered before running it and
 * un-registers it only when the call *throws*, so an observation that returned
 * tidily and said `{ok:false,code:...}` was filed as having answered the
 * request it never answered. The identical retry then came back
 * `llm_evidence_loop.already_answered` and was never run. A live build spent
 * two of its fourteen calls on that pair and came within two steps of its
 * no-progress guard (`run-mudwci8d-de88aa32`). Nothing had been looked at, and
 * the model was pointed at an evidence entry that was a refusal carrying
 * nothing.
 *
 * **A refused action is deliberately not this.** An action repeated with
 * nothing whatever having happened is the repeat the no-progress guard exists
 * for -- it would do the same thing again -- and that is what `mutationEpoch`
 * keys it on. An attempt that ran also moves `attemptEpoch` whether or not it
 * applied, so a refused action already frees every look. Both stay exactly as
 * strict as they were; only the look that refused itself changes.
 *
 * Read from the result's own two general statements and nothing else. Core does
 * not read the code -- codes are the domain's, and
 * `runtime/recovery/runtime-exploration.ts` says why Core must never learn one
 * -- while `ok` is already Core's own vocabulary here: the decision instruction
 * names `{ok:false,code:string}` and tells the model to read it as feedback.
 */
export function automationStudioLlmEvidenceLookWasRefused(result: { evidence: unknown; effect: "observe" | "mutate"; effectApplied: boolean }): boolean {
  if (result.effect === "mutate" || result.effectApplied) return false;
  return refusedItself(result.evidence);
}

/**
 * Whether a call did nothing at all: it applied no effect and answered `ok:
 * false`.
 *
 * This is the *progress* question, and it is not the repeat question above.
 * The two were one predicate, and because that one answers `false` for every
 * mutating tool, a refused action cleared the no-progress count. The comment
 * beside it explains why a refused action is not a refused *look* -- an
 * identical retry would do the same thing again, and `mutationEpoch` catches
 * that -- and every word of it stands. What it does not cover is a *different*
 * attempt each time: a new signature every call, so the repeat cache never
 * fires, and a cleared count every call, so the guard never fires either.
 *
 * Measured on 2026-09-24. `company-directory-register-page` spent 31 of its 45
 * build steps on `target_unobserved` -- the model naming a handle no packet had
 * shown -- with two successful calls among them, and ended in
 * `bootstrap.evidence_unusable_decision` after 44 provider calls
 * (`run-muf2bs04-f6fea9fe`). Eight other runs that day show the same shape,
 * rejections outnumbering everything else in the build loop. Nothing bounded
 * any of it.
 *
 * So an attempt that did not happen is not progress, whatever kind of tool it
 * was. A call that *did* something -- any applied effect -- still clears the
 * count, and so does a refusal with a look between it and the next, which is
 * what a model working around a refusal actually does.
 */
export function automationStudioLlmEvidenceNothingHappened(result: { evidence: unknown; effectApplied: boolean }): boolean {
  if (result.effectApplied) return false;
  return refusedItself(result.evidence);
}

/** The result's own `ok: false`, read as Core's vocabulary and never as a code. */
function refusedItself(evidence: unknown): boolean {
  return Boolean(evidence) && typeof evidence === "object" && !Array.isArray(evidence) && (evidence as { ok?: unknown }).ok === false;
}

/** A stable rendering of a value, so two equal requests render identically. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
