import type { AutomationStudioActionConsequence, AutomationStudioActionPermissionRequest, AutomationStudioGenerateFlowBootstrapAdaptationResult } from "../../framework/automation-service/index.ts";
import type { FlowIdProjectRequest } from "./flow.ts";
import type { AutomationStudioFlowTaskProcessing } from "../../runtime/flow-authoring/draft/index.ts";

export type FlowAdaptationRequest = FlowIdProjectRequest & {
  adaptationId: string;
};

export type ReviewFlowAdaptationRequest = FlowAdaptationRequest & {
  action: "approve" | "reject" | "apply" | "disable" | "revert" | "supersede" | "request_validation" | "switch_manual";
  reason?: string;
  supersededByAdaptationId?: string;
  authSessionId?: string;
  authorizationPin?: string;
};
