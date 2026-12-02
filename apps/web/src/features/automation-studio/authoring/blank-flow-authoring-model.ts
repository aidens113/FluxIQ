import { flowModelBinding, isEmptyOrchestrationParent, type FlowModelBinding } from "./flow-model-binding";

export const AUTOMATION_LLM_PROGRESS_LABELS = Object.freeze({
  checkingPriorEvidence: "Checking prior evidence",
  inspectingLiveTarget: "Inspecting live target",
  generatingProposal: "Generating proposal",
  readyForReview: "Ready for review"
});

export type BlankFlowAuthoringReadiness = {
  instructionReadiness?: { ready: boolean; instructionIds: string[] };
  loading: boolean;
  instructions: any[];
  router: any | null;
  subflowTotal: number;
  error: string;
};

function blankFlowRequestBase(projectId: string | null, flow: any, readiness: BlankFlowAuthoringReadiness, requireActiveInstruction: boolean): FlowModelBinding {
  const isBlank = isEmptyOrchestrationParent(flow) && !readiness.router && readiness.subflowTotal === 0;
  const hasActiveInstruction = readiness.instructionReadiness?.ready === true;
  if (readiness.loading || readiness.error || !isBlank || (requireActiveInstruction && !hasActiveInstruction)) return { ok: false };
  return flowModelBinding(projectId, flow);
}

/**
 * The build from the Flow's active instructions. It needs an active
 * instruction and a Flow with nothing built yet.
 */
export function blankFlowAuthoringRequest(projectId: string | null, flow: any, readiness: BlankFlowAuthoringReadiness): { ok: true; payload: { projectId: string; flowId: string } } | { ok: false } {
  const base = blankFlowRequestBase(projectId, flow, readiness, true);
  return base.ok ? { ok: true, payload: base.payload } : { ok: false };
}

/**
 * The website exploration. It needs no active instruction beforehand: the
 * person's task is saved as one immediately before the build.
 */
export function blankFlowExplorationRequest(projectId: string | null, flow: any, readiness: BlankFlowAuthoringReadiness): { ok: true; payload: { projectId: string; flowId: string } } | { ok: false } {
  const base = blankFlowRequestBase(projectId, flow, readiness, false);
  return base.ok ? { ok: true, payload: base.payload } : { ok: false };
}
