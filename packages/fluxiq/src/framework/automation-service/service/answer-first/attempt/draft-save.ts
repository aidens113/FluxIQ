// The Flow the attempt leaves behind (plan, D3, D11): the steps the framework drafted from the calls that worked and the model edited (t1037), assembled by
// the same check a legacy completion goes through and saved as an unverified candidate, which
// nothing runs or applies. Best effort, always: a draft that cannot be assembled or saved costs
// the draft and never the result, and the steps stay on the attempt's row, so nothing is lost.
//
// **Nobody is asked here.** The permission check handed to the assembly grants every step, because
// a step that did not run has done nothing, and a draft runs nothing. Asking would put a question
// to a person at the end of a task (plan, D13: never in the middle of a Flow), and it is the
// later attempt that runs this draft which goes through the gates.
//
// **A step on a control this attempt saw flip checks before it presses** (`../flow-run/stated-toggles.ts`),
// worked out here where the attempt's handles still mean what they meant, and kept by the task with
// the steps. A person's Run again learns nothing new of which state is wanted: what it flipped, it
// flipped because it was told to, so a step keeps what it had.
//
// **The saved Flow reads what the answer was read as** (lane t905). The answer is the output step's current version,
// after the steps appending to its output before it (`../result/output-group.ts`): a Flow whose read of any of them lost
// its conditions or columns is refused here and kept as steps, never saved
// to hand the next attempt another list (`../result/output-saved.ts`, run-mwcess01). And a read the result folded into a
// paging loop's read step (the same list read the same way, D2), with the press that only moved that list on for it, is
// left out: it is the loop's own work done again by hand, and saved after the loop it stops the Flow on a press with
// nothing left to press (`../result/loop-copies.ts`, run-mwcncux8).

import { randomUUID } from "node:crypto";
import type { AutomationStudioFlowCandidate } from "../../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import { automationStudioLlmStepLogNote } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioFlowCandidateDraftRecord } from "../../candidate-drafts/index.ts";
import type { AutomationStudioAnswerFirstStatedToggle } from "../task-memory/index.ts";
import { automationStudioAnswerFirstAccounting } from "./accounting.ts";
import { automationStudioAnswerFirstDraftAssembled, automationStudioAnswerFirstDraftCandidate, type AutomationStudioAnswerFirstDraftAssembly } from "../draft-assembly/index.ts";
import { automationStudioAnswerFirstRunActStepStamps } from "../run-acts/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "./state.ts";

export type AutomationStudioAnswerFirstDraftOutcome =
  | { kind: "saved"; record: AutomationStudioFlowCandidateDraftRecord; stated: AutomationStudioAnswerFirstStatedToggle[] }
  | { kind: "kept"; why: "not_assembled" | "not_saved"; codes: readonly string[] };

export async function automationStudioAnswerFirstSaveDraft(run: AutomationStudioAnswerFirstAttemptRun, summary: string): Promise<AutomationStudioAnswerFirstDraftOutcome> {
  const { input } = run;
  try {
    // The one assembly (`../draft-assembly/`); its steps become the attempt's, so the draft and the steps the task keeps (`./remember.ts`, after this) are the same.
    const made = await automationStudioAnswerFirstDraftAssembled(run, summary);
    run.steps = made.steps;
    run.result.draft(run.steps);
    if (!made.ok) {
      // Codes belong in a step log, which a person does not read: without them nobody can say why a draft saved nothing.
      automationStudioLlmStepLogNote(`The draft was refused and kept as steps only: ${made.said}`);
      return { kind: "kept", why: "not_assembled", codes: made.codes };
    }
    const record = await input.stores.drafts.save(draftRecord(run, made.summary, made.buildPlan));
    // Each act a call made is named by the saved step that call became, so the next run refuses that step by its name whatever its parameters say (`../run-acts/step-stamps.ts`, t1075).
    // Only once the Flow is saved: a name for a Flow nobody keeps would name a step of another. This writes the record after the ending's
    // first flush, so the task's memory waits for it before it keeps the done mark (`./remember.ts`, t1124).
    namedBySteps(run, made);
    // Its parts go to the library; a failure there is reported by name on the trace and changes nothing here (`../../project-parts/draft-parts.ts`).
    await input.parts?.saveDraft({ projectId: input.projectId, flowId: input.flowId, candidateId: record.candidateId, buildPlan: made.verdict.buildPlan, instructionIds: input.instructionIds, instructionText: input.instructionText, startLocation: input.startLocation });
    return { kind: "saved", record, stated: made.stated };
  } catch (error) {
    const code = error instanceof Error ? error.name : "unknown";
    automationStudioLlmStepLogNote(`The draft could not be saved and was kept as steps only: ${code}`);
    return { kind: "kept", why: "not_saved", codes: [code] };
  }
}

/**
 * The attempt's acts named by the saved steps their calls became (`../run-acts/step-stamps.ts`). A care taken after the
 * save: one that cannot be worked out costs the saved draft nothing, and is said in the step log; its acts are then known
 * by their identity alone, as before t1075.
 */
function namedBySteps(run: AutomationStudioAnswerFirstAttemptRun, made: Extract<AutomationStudioAnswerFirstDraftAssembly, { ok: true }>): void {
  try {
    run.record.calls.stepsOf(automationStudioAnswerFirstRunActStepStamps({ buildPlan: made.verdict.buildPlan, locator: made.verdict.locator, steps: run.steps }));
  } catch (error) {
    automationStudioLlmStepLogNote(`The saved steps could not name the acts their calls made, so those acts are known by what they were sent alone: ${error instanceof Error ? error.name : "unknown"}`);
  }
}

/** What the Flow it started from already checked, for the steps it still holds. */
export function automationStudioAnswerFirstHeldStated(run: Pick<AutomationStudioAnswerFirstAttemptRun, "route" | "steps">): AutomationStudioAnswerFirstStatedToggle[] {
  const kept = run.route === undefined || run.route.kind === "build" ? undefined : run.route.saved.stated;
  return (kept ?? []).filter((each) => run.steps.some((step) => (step.id ?? `#${step.position}`) === each.step));
}

function draftRecord(run: AutomationStudioAnswerFirstAttemptRun, summary: string, buildPlan: AutomationStudioFlowCandidate["buildPlan"]): AutomationStudioFlowCandidateDraftRecord {
  const { input } = run;
  const common = {
    kind: "flow_candidate_draft" as const, status: "draft" as const, verification: "not_performed" as const,
    candidateId: `candidate.${randomUUID()}`, projectId: input.projectId, flowId: input.flowId, sourceInstructionIds: [...input.instructionIds], instructionText: input.instructionText,
    baseSettingsRevision: input.baseSettingsRevision, accounting: automationStudioAnswerFirstAccounting(run), createdAt: Date.now()
  };
  const candidate = automationStudioAnswerFirstDraftCandidate(run, summary, buildPlan);
  if (!input.source) return { ...common, schemaVersion: 1, candidate };
  const { originalSources, originalInstructionsDigest } = input.source;
  // The same candidate, read as the bound one it is (`../draft-assembly/candidate.ts` writes both fields from the same source).
  return { ...common, schemaVersion: 2, originalSources, originalInstructionsDigest, sourceInstructionIds: [...originalSources.effectiveInstructionIds], candidate: { ...candidate, fingerprintVersion: "candidate.plan+original_sources.v2", originalInstructionsDigest } };
}
