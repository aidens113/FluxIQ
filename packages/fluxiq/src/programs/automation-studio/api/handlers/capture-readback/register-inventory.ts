import { endpointResource } from "../../../../_shared/iam/index.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../api-contracts/automation.ts";
import type { AutomationStudioApiDependencies } from "../dependencies.ts";
import { captureInventoryApiPayload } from "./inventory-payload.ts";

/** Actual stored source membership for authenticated review, including independent captures. */
export function registerDatasetCaptureInventoryEndpoint({ registry, service }: AutomationStudioApiDependencies): void {
  registry.register({
    programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.listDatasetCaptures,
    assistant: { hidden: "Original capture inventory is available only to authenticated review clients, never assistant tools." },
    permission: "programs.read", classification: "read", action: "studio:ListDatasetCaptures", accessLevel: "List",
    resource: endpointResource.project(),
    handler: async request => {
      const input = captureInventoryApiPayload(request.payload);
      await service.assertProjectDomainAccess(input.projectId, request.scope.domainId);
      const page = await service.runDatasets.captureReadback.inventory(input);
      return { ok: true, payload: page };
    }
  });
}
