// The state, signal and recording domain surfaces a run reads and writes.
// Starting, running and stopping a run are FluxNode runs (t1114: FluxNodes are
// the only way to use FluxIQ Core); their endpoints went with that.

import { endpointResource } from "../../../_shared/iam/index.ts";
import { AUTOMATION_STUDIO_ENDPOINTS, type AppendRecordingDomainEventRequest, type InspectStateDiffRequest, type ValidateRecordingDomainEventRequest } from "../../../../api-contracts/automation.ts";
import type { AutomationStudioApiDependencies } from "./dependencies.ts";

export function registerRuntimeExecutionEndpoints(dependencies: AutomationStudioApiDependencies): void {
  const { registry, service } = dependencies;
  registry.register({
    programId: "automation-studio",
    endpoint: AUTOMATION_STUDIO_ENDPOINTS.inspectStateDiff, assistant: { hidden: "An internal comparison of two saved states for the editor; a person asks what changed in words, not for this." },
    permission: "programs.read",
    classification: "read",
    action: "studio:InspectStateDiff",
    accessLevel: "Read",
    resource: endpointResource.workspace(),
    handler: async (request) => {
      const payload = (request.payload && typeof request.payload === "object" ? request.payload : {}) as InspectStateDiffRequest;
      return { ok: true, payload: await service.inspectStateDiff(payload) };
    }
  });
  registry.register({
    programId: "automation-studio",
    endpoint: AUTOMATION_STUDIO_ENDPOINTS.listSignalRegistries, assistant: { hidden: "An internal list the editor reads to fill its pickers; a person does not ask for it." },
    permission: "programs.read",
    classification: "read",
    action: "studio:ListSignalRegistries",
    accessLevel: "List",
    resource: endpointResource.workspace(),
    handler: async () => ({
      ok: true,
      payload: { signalRegistries: await service.listSignalRegistries() }
    })
  });
  registry.register({
    programId: "automation-studio",
    endpoint: AUTOMATION_STUDIO_ENDPOINTS.listRecordingDomains, assistant: { hidden: "An internal list the recorder reads to know the kinds of events it may send; a person does not ask for it." },
    permission: "programs.read",
    classification: "read",
    action: "studio:ListRecordingDomains",
    accessLevel: "List",
    resource: endpointResource.workspace(),
    handler: async () => ({
      ok: true,
      payload: { domains: service.listRecordingDomains() }
    })
  });
  registry.register({
    programId: "automation-studio",
    endpoint: AUTOMATION_STUDIO_ENDPOINTS.validateRecordingDomainEvent, assistant: { hidden: "Only the recorder calls it to check an event before sending it." },
    permission: "programs.read",
    classification: "read",
    action: "studio:ValidateRecordingDomainEvent",
    accessLevel: "Read",
    resource: endpointResource.workspace(),
    handler: async (request) => {
      const payload = (request.payload && typeof request.payload === "object" ? request.payload : {}) as ValidateRecordingDomainEventRequest;
      return { ok: true, payload: service.validateRecordingDomainEvent(payload) };
    }
  });
  registry.register({
    programId: "automation-studio",
    endpoint: AUTOMATION_STUDIO_ENDPOINTS.appendRecordingDomainEvent, assistant: { hidden: "Only the recorder calls it to add events as it records." },
    permission: "runtime.control",
    classification: "authoring",
    action: "studio:AppendRecordingDomainEvent",
    accessLevel: "Write",
    resource: endpointResource.projectChild("recording", "recordingId"),
    handler: async (request) => {
      const payload = (request.payload && typeof request.payload === "object" ? request.payload : {}) as AppendRecordingDomainEventRequest;
      const result = await service.appendRecordingDomainEvent(payload);
      return result.accepted
        ? { ok: true, payload: result }
        : { ok: false, error: result.issues.map((issue) => issue.message).join(" ") || "Recording event was rejected.", payload: result };
    }
  });
}
