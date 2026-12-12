import { randomUUID } from "node:crypto";
import {
  fluxNodeFieldSchemas,
  type FluxNodeRecording,
  type FluxNodeStartRecordingRequest,
  type FluxNodeStopRecordingRequest
} from "@fluxiq/contracts/fluxnode";
import type { ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayService } from "../../../../../client-gateway/index.ts";
import type { RecordingSession } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioClientGatewayBridge } from "../../../../../runtime/recording/client-gateway/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import { AutomationInstructionError } from "../../instruction-led/index.ts";
import type { FluxNodeCaller, FluxNodeServiceOutcome, FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import { fluxNodeHomeRefusal, type FluxNodeHomeSource } from "../homes/index.ts";
import { toFluxNodeRecording } from "./recording-view.ts";
import { resolveRecordingTargetSession } from "./session-target.ts";

export type FluxNodeRecordingControlSource = FluxNodeHomeSource & {
  service: Pick<AutomationStudioService, "projects" | "listRecordingSessions" | "updateRecording" | "deleteRecordings">;
  clientGateway?: Pick<ClientGatewayService, "ready" | "snapshot" | "isScopedSession" | "vouchesForClient"> | undefined;
  clientGatewayBridge?: Pick<AutomationStudioClientGatewayBridge, "startRecording" | "stopRecording"> | undefined;
  ownerProjectId: () => Promise<string>;
  now: () => number;
};

const ok = (value: FluxNodeRecording): FluxNodeServiceOutcome<FluxNodeRecording> => ({ ok: true, value });
const refuse = (refusal: FluxNodeServiceRefusal): FluxNodeServiceOutcome<FluxNodeRecording> => ({ ok: false, refusal });

export async function fluxNodeStartRecording(
  source: FluxNodeRecordingControlSource,
  caller: FluxNodeCaller,
  request: FluxNodeStartRecordingRequest
): Promise<FluxNodeServiceOutcome<FluxNodeRecording>> {
  if (!source.clientGateway || !source.clientGatewayBridge) {
    return refuse({ code: "invalid_request", message: "Client gateway recording control is unavailable." });
  }
  const target = await resolveRecordingTargetSession(source.clientGateway, caller, {
    ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
    ...(request.clientId === undefined ? {} : { clientId: request.clientId })
  });
  if (!target.ok) return target;
  const { session } = target;
  if (typeof session.activeRecordingId === "string" && session.activeRecordingId.length > 0) {
    return refuse({ code: "invalid_request", message: "That client session already has an active recording." });
  }
  const resolvedProject = await resolveStartProjectId(source, caller, session, request.home?.projectId);
  if (!resolvedProject.ok) return resolvedProject;
  const { projectId } = resolvedProject;
  const candidateId = `client.${session.clientId}.${source.now()}`;
  const recordingId = fluxNodeFieldSchemas.id.safeParse(candidateId).success ? candidateId : `rec-${randomUUID()}`;
  try {
    const recording = await source.clientGatewayBridge.startRecording({
      description: request.description,
      sessionId: session.sessionId,
      projectId,
      recordingId,
      ...(request.domainId === undefined ? {} : { domainId: request.domainId })
    });
    return ok(toFluxNodeRecording(recording, projectId));
  } catch (error) {
    return refuse(recordingControlError(error, "Core could not start that recording."));
  }
}

export async function fluxNodeStopRecording(
  source: FluxNodeRecordingControlSource,
  caller: FluxNodeCaller,
  request: FluxNodeStopRecordingRequest
): Promise<FluxNodeServiceOutcome<FluxNodeRecording>> {
  if (!source.clientGateway || !source.clientGatewayBridge) {
    return refuse({ code: "invalid_request", message: "Client gateway recording control is unavailable." });
  }
  if (request.home !== undefined) {
    const unhomed = await fluxNodeHomeRefusal(source, caller, request.home.projectId, "home");
    if (unhomed) return refuse(unhomed);
  }
  const target = await resolveRecordingTargetSession(source.clientGateway, caller, {
    ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
    ...(request.clientId === undefined ? {} : { clientId: request.clientId }),
    ...(request.recordingId === undefined ? {} : { recordingId: request.recordingId }),
    requireActiveRecording: true
  });
  if (!target.ok) return target;
  const { session } = target;
  const activeRecordingId = session.activeRecordingId!;
  const hintProjectId = request.home?.projectId ?? (typeof session.projectId === "string" && session.projectId ? session.projectId : undefined);
  const existing = await findActiveRecording(source.service, activeRecordingId, hintProjectId);
  const recordingProjectId = typeof existing?.metadata?.projectId === "string"
    ? existing.metadata.projectId
    : (typeof session.projectId === "string" && session.projectId ? session.projectId : undefined);
  if (request.home !== undefined && recordingProjectId !== request.home.projectId) {
    return refuse({ code: "invalid_request", message: "No active recording in that project matches that request." });
  }
  if (caller.principal === "person") {
    if (recordingProjectId === undefined) {
      return refuse({ code: "invalid_request", message: "No project you may use holds that recording." });
    }
    const unhomed = await fluxNodeHomeRefusal(source, caller, recordingProjectId, "home");
    if (unhomed) return refuse(unhomed);
  }
  try {
    const finalized = await source.clientGatewayBridge.stopRecording(session.sessionId);
    if (!finalized) return refuse({ code: "invalid_request", message: "No active recording matches that request." });
    return ok(toFluxNodeRecording(finalized, recordingProjectId));
  } catch (error) {
    return refuse(recordingControlError(error, "Core could not stop that recording."));
  }
}

async function resolveStartProjectId(
  source: FluxNodeRecordingControlSource,
  caller: FluxNodeCaller,
  session: ClientGatewaySession,
  requestedProjectId: string | undefined
): Promise<{ ok: true; projectId: string } | { ok: false; refusal: FluxNodeServiceRefusal }> {
  if (requestedProjectId !== undefined) {
    const unhomed = await fluxNodeHomeRefusal(source, caller, requestedProjectId, "home");
    return unhomed ? { ok: false, refusal: unhomed } : { ok: true, projectId: requestedProjectId };
  }
  const focused = typeof session.projectId === "string" ? session.projectId.trim() : "";
  if (focused.length > 0) {
    const unhomed = await fluxNodeHomeRefusal(source, caller, focused, "home");
    return unhomed ? { ok: false, refusal: unhomed } : { ok: true, projectId: focused };
  }
  if (caller.principal !== "person") {
    return { ok: true, projectId: await source.ownerProjectId() };
  }
  return { ok: false, refusal: { code: "invalid_request", message: "Name a home project for this recording." } };
}

async function findActiveRecording(
  service: Pick<AutomationStudioService, "listRecordingSessions">,
  recordingId: string,
  projectId: string | undefined
): Promise<RecordingSession | undefined> {
  const recordings = await service.listRecordingSessions(projectId);
  return recordings.find((item) => item.recordingId === recordingId);
}

function recordingControlError(error: unknown, fallbackMessage: string): FluxNodeServiceRefusal {
  if (error instanceof AutomationInstructionError) return { code: "invalid_request", message: error.message };
  if (error instanceof Error) {
    if (error.message === "recording.scoped_session_refused" || error.message.startsWith("Unknown client gateway session:") || error.message.startsWith("Client session is")) {
      return { code: "invalid_request", message: error.message };
    }
  }
  return { code: "internal", message: fallbackMessage };
}
