import { endpointResource } from "../../../../_shared/iam/index.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../api-contracts/automation.ts";
import { captureReadbackApiPayload } from "./payload.ts";
import type { AutomationStudioApiDependencies } from "../dependencies.ts";

/** Thin authenticated controller. Raw captures are deliberately unavailable to assistant tools. */
export function registerDatasetCaptureReadbackEndpoint({ registry, service }: AutomationStudioApiDependencies): void {
  registry.register({
    programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.getDatasetCapturePage,
    assistant: { hidden: "Original capture bytes are available only to authenticated review clients, never assistant tools." },
    permission: "programs.read", classification: "read", action: "studio:GetDatasetCapturePage", accessLevel: "Read",
    resource: endpointResource.projectChild("dataset", "captureId"),
    handler: async request => {
      const input = captureReadbackApiPayload(request.payload);
      await service.assertProjectDomainAccess(input.projectId, request.scope.domainId);
      const page = await service.runDatasets.captureReadback.page(input);
      return { ok: true, payload: page };
    }
  });
}
