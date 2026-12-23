// Builds the repeat guard and loop-detection watch for one evidence loop from a single
// resolved repeat policy, timing resolver, and repeatability predicate.

import type { JsonObject } from "../../../core/index.ts";
import { automationStudioFlowDraftDeclaresLasting } from "../../flow-authoring/draft/index.ts";
import { automationStudioLlmLoopWatch, type AutomationStudioLlmLoopAskedRepeats, type AutomationStudioLlmLoopAttemptRecord, type AutomationStudioLlmLoopWatch } from "./loop-detection/index.ts";
import { automationStudioLlmEvidenceRepeatGuard, type AutomationStudioLlmEvidenceRepeatGuard } from "./outcomes.ts";
import { resolveAutomationStudioLlmRepeatPolicy, type AutomationStudioLlmRepeatPolicyInput, type AutomationStudioLlmResolvedRepeatPolicy } from "./policy.ts";
import { automationStudioLlmEvidenceTimingOfNodes } from "./timing-of-nodes.ts";

export type AutomationStudioLlmRepeatControlsInput = {
  policy?: AutomationStudioLlmRepeatPolicyInput | undefined;
  draftOf?: ((toolId: string) => string | undefined) | undefined;
  definitionOf?: Parameters<typeof automationStudioLlmEvidenceTimingOfNodes>[0];
  isRepeatable?: ((toolId: string, input: JsonObject) => boolean) | undefined;
  attemptRecord?: AutomationStudioLlmLoopAttemptRecord | undefined;
  refuseActs?: boolean | undefined;
  askedRepeats?: AutomationStudioLlmLoopAskedRepeats | undefined;
};

export type AutomationStudioLlmRepeatControls = {
  repeatPolicy: AutomationStudioLlmResolvedRepeatPolicy;
  repeats: AutomationStudioLlmEvidenceRepeatGuard;
  loops: AutomationStudioLlmLoopWatch;
};

/** Resolves the repeat policy and wires the repeat guard and loop watch on shared settings. */
export function automationStudioLlmRepeatControls(input: AutomationStudioLlmRepeatControlsInput): AutomationStudioLlmRepeatControls {
  const repeatPolicy = resolveAutomationStudioLlmRepeatPolicy(input.policy);
  const timingOf = automationStudioLlmEvidenceTimingOfNodes(input.definitionOf);
  const repeats = automationStudioLlmEvidenceRepeatGuard({
    draftOf: input.draftOf,
    timingOf,
    policy: repeatPolicy,
    isRepeatable: input.isRepeatable
  });
  const loops = automationStudioLlmLoopWatch({
    record: input.attemptRecord,
    holds: (toolId, value, state) => repeats.blocks(toolId, value, state) !== undefined,
    refuseActs: input.refuseActs,
    askedRepeats: input.askedRepeats,
    timingOf,
    policy: repeatPolicy,
    isRepeatable: input.isRepeatable
  });
  return { repeatPolicy, repeats, loops };
}

/**
 * Whether a call carried lasting consequences either as written by the model or as
 * resolved and gated by the host/environment execution record.
 */
export function automationStudioLlmCallDeclaresLasting(input: {
  decisionInput: JsonObject;
  ranWith?: JsonObject | undefined;
  draft?: { input?: JsonObject | undefined; ranWith?: JsonObject | undefined } | undefined;
}): boolean {
  return automationStudioFlowDraftDeclaresLasting(input.decisionInput.consequences)
    || automationStudioFlowDraftDeclaresLasting(input.ranWith?.consequences)
    || automationStudioFlowDraftDeclaresLasting(input.draft?.input?.consequences)
    || automationStudioFlowDraftDeclaresLasting(input.draft?.ranWith?.consequences);
}
