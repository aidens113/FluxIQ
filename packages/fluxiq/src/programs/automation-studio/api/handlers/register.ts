// The single entry point consumers see. It owns no endpoint of its own: it
// builds the dependency record once and hands it to each group in the order
// the endpoints were originally registered.

import type { AutomationStudioApiDependencies } from "./dependencies.ts";
import type { GlobalProgramApiRegistry } from "../../../_shared/api.ts";
import type { AutomationStudioService } from "../../../../framework/automation-service/index.ts";
import type { IdentityAccessService } from "../../../identity-access/index.ts";
import type { AutomationStudioClientGatewayBridge } from "../../../../runtime/recording/client-gateway/index.ts";
import type { ClientGatewayService } from "../../../../client-gateway/index.ts";
import { registerProjectEndpoints } from "./projects.ts";
import { registerCacheEndpoints } from "./caches.ts";
import { registerWorkspaceEndpoints } from "./workspace.ts";
import { registerFlowEndpoints } from "./flows.ts";
import { registerGraphRevisionEndpoints } from "./graph-revisions.ts";
import { registerFlowLifecycleEndpoints } from "./flow-lifecycle.ts";
import { registerArtifactEndpoints } from "./artifacts.ts";
import { registerRecordingEndpoints } from "./recordings.ts";
import { registerRuntimeSessionEndpoints } from "./runtime-sessions.ts";
import { registerSubflowEndpoints } from "./subflows.ts";
import { registerProjectPartEndpoints } from "./project-parts.ts";
import { registerInstructionEndpoints } from "./instructions.ts";
import { registerRunEndpoints } from "./runs.ts";
import { registerAcrossProjectEndpoints } from "./across-projects/index.ts";
import { registerRunDatasetEndpoints } from "./datasets.ts";
import { registerDatasetCaptureReadbackEndpoint, registerDatasetCaptureInventoryEndpoint } from "./capture-readback/index.ts";
import { registerAutomationStudioConversationEndpoints } from "./conversations.ts";
import { registerAutomationStudioActivityEndpoints } from "./activity.ts";
import { registerRouterEndpoints } from "./router.ts";
import { registerLlmGenerationEndpoints } from "./llm-generation.ts";
import { registerRuntimeExecutionEndpoints } from "./runtime-execution.ts";
import { registerRunControlEndpoints } from "./run-control.ts";
import { registerProjectTaskEndpoints, registerTaskAttemptEndpoints, registerTaskKnownFlowEndpoint } from "./task/index.ts";
import { registerClientGatewayEndpoints } from "./client-gateway.ts";
import { registerRuntimeIdentityEndpoint } from "./diagnostics/index.ts";
import { registerPanelAssistantEndpoints } from "../panel-assistant/index.ts";
import { registerFlowOutlineEndpoints } from "../flow-outline/index.ts";
import { AutomationStudioProjectOwnerships } from "../../../../framework/persistence/automation/ownership/index.ts";
import { automationStudioConversationRunLinks } from "../../../../framework/automation-service/service/conversation-requests/index.ts";

export function registerAutomationStudioApi(registry: GlobalProgramApiRegistry, service: AutomationStudioService, identityAccess?: IdentityAccessService, clientGatewayBridge?: AutomationStudioClientGatewayBridge, clientGateway?: ClientGatewayService): void {
  const dependencies: AutomationStudioApiDependencies = { registry, service, identityAccess, clientGatewayBridge, clientGateway };
  // Who owns each project, for `fluxiq:ResourceOwner`; a project's children are evaluated against it (`../ownership/`).
  registry.registerResourceOwners("project", AutomationStudioProjectOwnerships.create(service, identityAccess));
  registerProjectEndpoints(dependencies);
  registerCacheEndpoints(dependencies);
  registerWorkspaceEndpoints(dependencies);
  registerFlowEndpoints(dependencies);
  registerGraphRevisionEndpoints(dependencies);
  registerFlowOutlineEndpoints(dependencies);
  registerFlowLifecycleEndpoints(dependencies);
  registerArtifactEndpoints(dependencies);
  registerRecordingEndpoints(dependencies);
  registerRuntimeSessionEndpoints(dependencies);
  registerSubflowEndpoints(dependencies);
  registerProjectPartEndpoints(dependencies);
  registerInstructionEndpoints(dependencies);
  registerRunEndpoints(dependencies);
  registerAcrossProjectEndpoints(dependencies);
  registerRunDatasetEndpoints(dependencies);
  registerDatasetCaptureReadbackEndpoint(dependencies);
  registerDatasetCaptureInventoryEndpoint(dependencies);
  registerTaskAttemptEndpoints(dependencies);
  registerProjectTaskEndpoints(dependencies);
  registerTaskKnownFlowEndpoint(dependencies);
  // The conversation endpoints take their own dependency record: the registry, the narrow service surface they use, and what checks an answer's PIN.
  registerAutomationStudioConversationEndpoints({ registry, service, identityAccess, runLinks: automationStudioConversationRunLinks(service) });
  // Read on each call, never at registration: only this instance's own projects' activity is answered.
  registerAutomationStudioActivityEndpoints({ registry, holds: (projectId) => service.projects.held.holds(projectId) });
  registerRouterEndpoints(dependencies);
  registerLlmGenerationEndpoints(dependencies);
  registerRuntimeExecutionEndpoints(dependencies);
  registerRunControlEndpoints(dependencies);
  registerClientGatewayEndpoints(dependencies);
  registerRuntimeIdentityEndpoint(dependencies);
  registerPanelAssistantEndpoints(dependencies);
}
