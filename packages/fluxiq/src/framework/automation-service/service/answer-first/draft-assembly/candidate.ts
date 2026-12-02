// The draft as a candidate (plan, D3): what the saved draft holds (`../attempt/draft-save.ts`) and what the offline engine runs
// (`../offline-engine/check.ts`), made the one way.

import { automationStudioCandidateFingerprint as fingerprint, type AutomationStudioFlowCandidate } from "../../../../../runtime/flow-authoring/bootstrap/candidate/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";

/** The draft as a candidate: revision 1, fingerprinted with what it was written from. Also what the offline engine runs (`../offline-engine/check.ts`). */
export function automationStudioAnswerFirstDraftCandidate(run: Pick<AutomationStudioAnswerFirstAttemptRun, "input">, summary: string, buildPlan: AutomationStudioFlowCandidate["buildPlan"]): AutomationStudioFlowCandidate {
  const { input } = run;
  const base = { baseDependencyDigest: input.baseDependencyDigest, instructionText: input.instructionText, projectId: input.projectId, flowId: input.flowId };
  const candidate = { revision: 1, baseDependencyDigest: input.baseDependencyDigest, status: "draft" as const, summary, buildPlan, changedPaths: [] };
  if (!input.source) return { ...candidate, digest: fingerprint.candidate({ ...base, buildPlan }) };
  const { originalInstructionsDigest } = input.source;
  return { ...candidate, digest: fingerprint.candidate({ ...base, buildPlan, originalInstructionsDigest }), fingerprintVersion: "candidate.plan+original_sources.v2", originalInstructionsDigest };
}
