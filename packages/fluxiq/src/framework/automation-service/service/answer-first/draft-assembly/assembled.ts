// The Flow an attempt's steps make (plan, D3, D11; t1114 B10c): the one assembly both the saved draft (`../attempt/draft-save.ts`)
// and the offline engine (`../offline-engine/check.ts`) use, so the Flow the engine runs is exactly the Flow that is saved.
//
// From the attempt's steps, in order: the known start's steps this attempt never ran left out (`./known-start.ts`, t1125);
// a secret input's stand-in default taken out (`../flow-run/without-secret-defaults.ts`: a step's bindings are the ones its call wrote);
// the reads that only repeat a paging loop's own work by hand left out, with the presses that moved the list on for
// them (`../result/loop-copies.ts`, run-mwcncux8); the result's processing written into its output steps' record outputs
// (`../result-processing/`, t970); the check a legacy completion goes through; every step whose rows are the answer
// held as it was read (`../result/output-saved.ts`, run-mwcess01); and each step on a control the attempt saw flip
// stamped to check its state before it presses (`../flow-run/stated-toggles.ts`).
//
// **It changes nothing on the attempt.** It answers the steps it assembled; the saved draft then makes them the
// attempt's (`../attempt/draft-save.ts`). The result feed is handed them only while the assembly reads its output group, and
// is given the attempt's own steps back after.
//
// **Nobody is asked here.** The permission check handed to the assembly grants every step, because a step that did
// not run has done nothing, and a draft runs nothing (plan, D13: never in the middle of a Flow).

import { automationStudioLlmStepLogNote, checkAutomationStudioFlowBootstrapCompletion } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioFlowBuildPlan, AutomationStudioFlowBootstrapIssueLocator } from "../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { automationStudioFlowDraftStepCopy, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstStampedPlan, automationStudioAnswerFirstStatedToggles, automationStudioAnswerFirstWithoutSecretDefaults } from "../flow-run/index.ts";
import { automationStudioAnswerFirstResultLoopCopies, automationStudioAnswerFirstResultOutputSaved, type AutomationStudioAnswerFirstResultSavedRead } from "../result/index.ts";
import { automationStudioAnswerFirstResultVersionOf } from "../result-feed/index.ts";
import { automationStudioAnswerFirstStepsWithResultProcessing } from "../result-processing/index.ts";
import type { AutomationStudioAnswerFirstStatedToggle } from "../task-memory/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { automationStudioAnswerFirstWithoutUnrunKnownStart } from "./known-start.ts";

type Verdict = Extract<Awaited<ReturnType<typeof checkAutomationStudioFlowBootstrapCompletion>>, { ok: true }>;

/** The assembled Flow and the steps it was made from, or why those steps make none. */
export type AutomationStudioAnswerFirstDraftAssembly =
  | {
    ok: true;
    steps: AutomationStudioFlowDraftStep[];
    summary: string;
    /** The plan with the stated toggles stamped in: what is saved, and what the offline engine runs. */
    buildPlan: AutomationStudioFlowBuildPlan;
    locator: AutomationStudioFlowBootstrapIssueLocator | undefined;
    verdict: Verdict;
    stated: AutomationStudioAnswerFirstStatedToggle[];
  }
  | { ok: false; steps: AutomationStudioFlowDraftStep[]; codes: readonly string[]; said: string };

/**
 * The attempt's steps made into its Flow (header). `upTo` assembles only the steps up to that number, which is how the
 * offline engine runs part of a Flow; `quiet` keeps the step log for the save, which is what it describes.
 */
export async function automationStudioAnswerFirstDraftAssembled(run: AutomationStudioAnswerFirstAttemptRun, summary: string, options: { upTo?: number | undefined; quiet?: boolean | undefined } = {}): Promise<AutomationStudioAnswerFirstDraftAssembly> {
  const { input } = run;
  try {
    const own = automationStudioAnswerFirstWithoutUnrunKnownStart(run, run.steps);
    // Each step's bindings are the ones its call wrote; only a secret's stand-in default is taken out (`../flow-run/without-secret-defaults.ts`).
    const bound = automationStudioAnswerFirstWithoutSecretDefaults(own);
    const upTo = options.upTo;
    const ranged = upTo === undefined ? bound : bound.filter((step) => step.position <= upTo);
    // The result feed holds the steps without the loop copies while the output group is read off them (header).
    const steps = automationStudioAnswerFirstStepsWithResultProcessing({ result: run.result, resultProcessing: run.resultProcessing, steps: withoutLoopCopies(run, ranged, options.quiet === true) });
    const verdict = await checkAutomationStudioFlowBootstrapCompletion({
      result: { summary }, projectId: input.projectId, flowId: input.flowId, registry: input.registry, resolution: input.resolution, size: input.size, binding: input.binding,
      permissionFor: () => async () => ({ permitted: true, missing: [], requestId: null }),
      draftSteps: steps, routeSignaturesOf: input.routing.signaturesOf, instructionText: input.instructionText,
      ...(input.startLocation === undefined ? {} : { startLocation: input.startLocation })
    });
    // Each issue's code and where it is, as the next attempt's opening prints them (`../attempt/opening.ts`): which step, and not only that some step failed.
    if (!verdict.ok) return { ok: false, steps, codes: verdict.codes, said: [...verdict.codes, ...verdict.issues.map((issue) => `${issue.code} at ${issue.path}`)].join(", ") || "no code given" };
    // Every step whose rows are the answer must be held: the output step, and the steps appending to its output before it.
    const reads = savedReads(run, verdict, steps);
    const held = run.result.port.outputGroup().map((step) => automationStudioAnswerFirstResultOutputSaved(step, reads)).find((each) => !each.ok);
    if (held && !held.ok) return { ok: false, steps, codes: [held.code], said: `${held.code}. ${held.said}` };
    const stated = statedOf(run, verdict, steps);
    return { ok: true, steps, summary: verdict.summary, buildPlan: automationStudioAnswerFirstStampedPlan(input, verdict.buildPlan, verdict.locator, steps, stated), locator: verdict.locator, verdict, stated };
  } finally {
    run.result.draft(run.steps);
  }
}

/** The steps without the reads that repeat a paging loop's own work by hand, and the presses that moved the list on for them (header). */
function withoutLoopCopies(run: AutomationStudioAnswerFirstAttemptRun, steps: readonly AutomationStudioFlowDraftStep[], quiet: boolean): AutomationStudioFlowDraftStep[] {
  run.result.draft([...steps]);
  const copies = automationStudioAnswerFirstResultLoopCopies([...steps], run.result.port.ledger(), run.result.idOf);
  if (!copies.size) return [...steps];
  if (!quiet) automationStudioLlmStepLogNote(`Left out of the saved Flow as a paging loop's own work done again by hand: steps ${[...copies].map((step) => step.position).sort((one, other) => one - other).join(", ")}.`);
  const kept = steps.map((step) => (copies.has(step) ? { ...automationStudioFlowDraftStepCopy(step), disposition: "dropped" as const } : step));
  run.result.draft(kept);
  return kept;
}

/**
 * What each plan read was authored as, what the assembly was handed for it (`ranWith ?? input`, which a domain may keep in
 * the authored words and resolve again at assembly), and what was assembled, by its stable ledger step id.
 */
function savedReads(run: AutomationStudioAnswerFirstAttemptRun, verdict: Verdict, steps: readonly AutomationStudioFlowDraftStep[]): Map<string, AutomationStudioAnswerFirstResultSavedRead> {
  const saved = new Map<string, AutomationStudioAnswerFirstResultSavedRead>();
  for (const [subflowIndex, subflow] of verdict.buildPlan.plan.subflows.entries()) {
    for (const [nodeIndex, node] of subflow.nodes.entries()) {
      const place = verdict.locator?.nodes[`${subflowIndex}.${nodeIndex}`];
      const step = place === undefined ? undefined : steps.find((each) => (place.draftStepId !== undefined ? each.id === place.draftStepId : each.position === place.draftStep));
      if (step) saved.set(run.result.idOf(step), {
        written: automationStudioAnswerFirstResultVersionOf(step.input),
        recorded: automationStudioAnswerFirstResultVersionOf(step.ranWith ?? step.input),
        saved: automationStudioAnswerFirstResultVersionOf({ parameters: node.parameters ?? {} })
      });
    }
  }
  return saved;
}

/** What each step checks for: what it was already known to, and what this attempt saw flip. A care taken: one that cannot be worked out costs the draft nothing. */
function statedOf(run: AutomationStudioAnswerFirstAttemptRun, verdict: Verdict, steps: readonly AutomationStudioFlowDraftStep[]): AutomationStudioAnswerFirstStatedToggle[] {
  const held = heldStated(run.route, steps);
  if (run.askedAgain) return held;
  try {
    const { input } = run;
    const seen = automationStudioAnswerFirstStatedToggles({
      buildPlan: verdict.buildPlan, locator: verdict.locator, handleViews: verdict.handleViews, explored: run.permissions?.exploredToggles?.list() ?? [], saved: [...steps],
      takesEnsureState: (definitionId) => input.registry.get(definitionId, input.resolution)?.parameters.some((parameter) => parameter.id === "ensureState") === true
    });
    return [...held.filter((each) => !seen.some((other) => other.step === each.step)), ...seen];
  } catch (error) {
    automationStudioLlmStepLogNote(`The saved steps' checked states could not be worked out, so they stay plain presses: ${error instanceof Error ? error.name : "unknown"}`);
    return held;
  }
}

/** What the Flow the attempt started from already checked, for the steps it still holds. */
function heldStated(route: AutomationStudioAnswerFirstAttemptRun["route"], steps: readonly AutomationStudioFlowDraftStep[]): AutomationStudioAnswerFirstStatedToggle[] {
  const kept = route === undefined || route.kind === "build" ? undefined : route.saved.stated;
  return (kept ?? []).filter((each) => steps.some((step) => (step.id ?? `#${step.position}`) === each.step));
}
