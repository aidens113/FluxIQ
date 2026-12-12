import { fluxNodeFieldSchemas, type FluxNodeRecording } from "@fluxiq/contracts/fluxnode";
import type { RecordingSession } from "../../../../../flows/authoring/model/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeCaller, FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import { fluxNodeHomeRefusal, type FluxNodeHomeSource } from "../homes/index.ts";

function optionalId(value: unknown): string | undefined {
  return typeof value === "string" && fluxNodeFieldSchemas.id.safeParse(value).success ? value : undefined;
}

function latestTimelineTimestamp(recording: RecordingSession): number {
  return recording.timeline.reduce((latest, entry) => Math.max(latest, typeof entry.timestamp === "number" ? entry.timestamp : 0), 0);
}

/** Projects a stored `RecordingSession` into the neutral `FluxNodeRecording` contract. */
export function toFluxNodeRecording(recording: RecordingSession, fallbackProjectId?: string): FluxNodeRecording {
  const projectId = optionalId(recording.metadata?.projectId) ?? optionalId(fallbackProjectId);
  const rawName = typeof recording.metadata?.name === "string" ? recording.metadata.name.trim() : "";
  const name = rawName && fluxNodeFieldSchemas.shortText.safeParse(rawName).success ? rawName : undefined;
  const rawDescription = typeof recording.description === "string" ? recording.description.trim() : "";
  const description = rawDescription && fluxNodeFieldSchemas.personText.safeParse(rawDescription).success ? rawDescription : undefined;
  const archived = typeof recording.metadata?.archived === "boolean" ? recording.metadata.archived : undefined;
  const rawDomainId = recording.environment?.domainId !== undefined ? recording.environment.domainId : recording.metadata?.domainId;
  const domainId = rawDomainId === null ? null : optionalId(rawDomainId);
  const clientId = optionalId(recording.metadata?.clientId);
  const sessionId = optionalId(recording.metadata?.sessionId);
  const updatedAt = Math.max(recording.endedAt ?? 0, latestTimelineTimestamp(recording), recording.startedAt);
  const eventCount = typeof recording.metadata?.eventCount === "number" ? recording.metadata.eventCount : recording.timeline.length;
  const noteCount = typeof recording.metadata?.noteCount === "number" ? recording.metadata.noteCount : recording.notes.length;
  return {
    recordingId: recording.recordingId,
    ...(projectId === undefined ? {} : { projectId }),
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
    ...(archived === undefined ? {} : { archived }),
    status: recording.endedAt === undefined ? "recording" : "completed",
    ...(domainId === undefined ? {} : { domainId }),
    ...(clientId === undefined ? {} : { clientId }),
    ...(sessionId === undefined ? {} : { sessionId }),
    startedAt: recording.startedAt,
    ...(recording.endedAt === undefined ? {} : { endedAt: recording.endedAt }),
    updatedAt,
    eventCount,
    noteCount
  };
}

/** Enumerates every project in the workspace that `caller` is permitted to access, failing closed on internal errors. */
export async function authorizedProjectIds(
  source: FluxNodeHomeSource,
  caller: FluxNodeCaller
): Promise<{ ok: true; projectIds: string[] } | { ok: false; refusal: FluxNodeServiceRefusal }> {
  const index = await source.service.projects.readProjectIndex();
  const projectIds: string[] = [];
  for (const project of index.projects) {
    const refusal = await fluxNodeHomeRefusal(source, caller, project.id, "home");
    if (refusal === undefined) {
      projectIds.push(project.id);
      continue;
    }
    if (refusal.code === "internal") return { ok: false, refusal };
  }
  return { ok: true, projectIds };
}

/** Loads recordings for `projectId` and strictly filters to those stamped with `projectId`. */
export async function loadProjectRecordings(
  service: Pick<AutomationStudioService, "listRecordingSessions">,
  projectId: string
): Promise<RecordingSession[]> {
  const listed = await service.listRecordingSessions(projectId);
  return listed.filter((recording) => recording.metadata?.projectId === projectId);
}
