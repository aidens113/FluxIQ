import {
  fluxNodeFieldSchemas,
  fluxNodeListRecordingsQuerySchema,
  type FluxNodeDeleteRecordingsRequest,
  type FluxNodeDeleteRecordingsResponse,
  type FluxNodeDescribeRecordingRequest,
  type FluxNodeListRecordingsQuery,
  type FluxNodeListRecordingsResponse,
  type FluxNodeRecording
} from "@fluxiq/contracts/fluxnode";
import type { RecordingSession } from "../../../../../flows/authoring/model/index.ts";
import type { FluxNodeCaller, FluxNodeServiceOutcome, FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import { fluxNodeHomeRefusal } from "../homes/index.ts";
import type { FluxNodeRecordingControlSource } from "./control.ts";
import { authorizedProjectIds, loadProjectRecordings, toFluxNodeRecording } from "./recording-view.ts";

export type FluxNodeRecordingsSource = FluxNodeRecordingControlSource;

function refuse<T>(refusal: FluxNodeServiceRefusal): FluxNodeServiceOutcome<T> {
  return { ok: false, refusal };
}

export async function fluxNodeDescribeRecording(
  source: FluxNodeRecordingsSource,
  caller: FluxNodeCaller,
  recordingId: string,
  request: FluxNodeDescribeRecordingRequest
): Promise<FluxNodeServiceOutcome<FluxNodeRecording>> {
  if (!fluxNodeFieldSchemas.id.safeParse(recordingId).success) {
    return refuse({ code: "invalid_request", message: "No recording has that id." });
  }
  const fields = {
    ...(request.name === undefined ? {} : { name: request.name }),
    ...(request.description === undefined ? {} : { description: request.description }),
    ...(request.archived === undefined ? {} : { archived: request.archived })
  };

  if (request.home !== undefined) {
    const projectId = request.home.projectId;
    const unhomed = await fluxNodeHomeRefusal(source, caller, projectId, "home");
    if (unhomed) return refuse(unhomed);
    const recordings = await loadProjectRecordings(source.service, projectId);
    if (!recordings.some((item) => item.recordingId === recordingId)) {
      return refuse({ code: "invalid_request", message: caller.principal === "person" ? "No recording in a project you may use has that id." : "No recording in that project has that id." });
    }
    const updated = await source.service.updateRecording({ projectId, recordingId, ...fields });
    return { ok: true, value: toFluxNodeRecording(updated, projectId) };
  }

  if (caller.principal === "person") {
    const authorized = await authorizedProjectIds(source, caller);
    if (!authorized.ok) return refuse(authorized.refusal);
    for (const projectId of authorized.projectIds) {
      const recordings = await loadProjectRecordings(source.service, projectId);
      if (recordings.some((item) => item.recordingId === recordingId)) {
        const updated = await source.service.updateRecording({ projectId, recordingId, ...fields });
        return { ok: true, value: toFluxNodeRecording(updated, projectId) };
      }
    }
    return refuse({ code: "invalid_request", message: "No recording in a project you may use has that id." });
  }

  const index = await source.service.projects.readProjectIndex();
  for (const project of index.projects) await source.service.listRecordingSessions(project.id);
  const existing = (await source.service.listRecordingSessions()).find((item) => item.recordingId === recordingId);
  if (!existing) return refuse({ code: "invalid_request", message: "No recording has that id." });
  const projectId = typeof existing.metadata?.projectId === "string" ? existing.metadata.projectId : undefined;
  const updated = await source.service.updateRecording({ ...(projectId === undefined ? {} : { projectId }), recordingId, ...fields });
  return { ok: true, value: toFluxNodeRecording(updated, projectId) };
}

export async function fluxNodeListRecordings(
  source: FluxNodeRecordingsSource,
  caller: FluxNodeCaller,
  query: FluxNodeListRecordingsQuery
): Promise<FluxNodeServiceOutcome<FluxNodeListRecordingsResponse>> {
  const parsed = fluxNodeListRecordingsQuerySchema.parse(query);
  let items: RecordingSession[];

  if (parsed.home !== undefined) {
    const unhomed = await fluxNodeHomeRefusal(source, caller, parsed.home, "home");
    if (unhomed) return refuse(unhomed);
    items = await loadProjectRecordings(source.service, parsed.home);
  } else if (caller.principal === "person") {
    const authorized = await authorizedProjectIds(source, caller);
    if (!authorized.ok) return refuse(authorized.refusal);
    const allowed = new Set(authorized.projectIds);
    for (const projectId of authorized.projectIds) await source.service.listRecordingSessions(projectId);
    items = (await source.service.listRecordingSessions()).filter(
      (recording) => typeof recording.metadata?.projectId === "string" && allowed.has(recording.metadata.projectId)
    );
  } else {
    const index = await source.service.projects.readProjectIndex();
    for (const project of index.projects) await source.service.listRecordingSessions(project.id);
    items = await source.service.listRecordingSessions();
  }

  const sorted = [...items].sort((left, right) => right.startedAt - left.startedAt || left.recordingId.localeCompare(right.recordingId));
  const slice = sorted.slice(parsed.offset, parsed.offset + parsed.limit).map((item) => toFluxNodeRecording(item));
  return { ok: true, value: { recordings: slice, total: sorted.length, limit: parsed.limit, offset: parsed.offset } };
}

export async function fluxNodeDeleteRecordings(
  source: FluxNodeRecordingsSource,
  caller: FluxNodeCaller,
  request: FluxNodeDeleteRecordingsRequest
): Promise<FluxNodeServiceOutcome<FluxNodeDeleteRecordingsResponse>> {
  const requestedIds = [...new Set(request.recordingIds)];

  if (request.home !== undefined) {
    const projectId = request.home.projectId;
    const unhomed = await fluxNodeHomeRefusal(source, caller, projectId, "home");
    if (unhomed) return refuse(unhomed);
    const inProject = new Set((await loadProjectRecordings(source.service, projectId)).map((item) => item.recordingId));
    const matched = requestedIds.filter((recordingId) => inProject.has(recordingId));
    if (matched.length === 0) return { ok: true, value: { deletedRecordingIds: [], deletedProposalIds: [] } };
    return { ok: true, value: await source.service.deleteRecordings({ projectId, recordingIds: matched }) };
  }

  const byProject = new Map<string | undefined, string[]>();
  const requestedSet = new Set(requestedIds);

  if (caller.principal === "person") {
    const authorized = await authorizedProjectIds(source, caller);
    if (!authorized.ok) return refuse(authorized.refusal);
    const allowed = new Set(authorized.projectIds);
    for (const projectId of authorized.projectIds) await source.service.listRecordingSessions(projectId);
    for (const recording of await source.service.listRecordingSessions()) {
      if (!requestedSet.has(recording.recordingId)) continue;
      const projectId = typeof recording.metadata?.projectId === "string" ? recording.metadata.projectId : undefined;
      if (projectId === undefined || !allowed.has(projectId)) continue;
      const group = byProject.get(projectId) ?? [];
      group.push(recording.recordingId);
      byProject.set(projectId, group);
    }
  } else {
    const index = await source.service.projects.readProjectIndex();
    for (const project of index.projects) await source.service.listRecordingSessions(project.id);
    for (const recording of await source.service.listRecordingSessions()) {
      if (!requestedSet.has(recording.recordingId)) continue;
      const projectId = typeof recording.metadata?.projectId === "string" ? recording.metadata.projectId : undefined;
      const group = byProject.get(projectId) ?? [];
      group.push(recording.recordingId);
      byProject.set(projectId, group);
    }
  }

  const deletedRecordingIds = new Set<string>();
  const deletedProposalIds = new Set<string>();
  for (const [projectId, recordingIds] of byProject) {
    const deleted = await source.service.deleteRecordings({ ...(projectId === undefined ? {} : { projectId }), recordingIds });
    for (const id of deleted.deletedRecordingIds) deletedRecordingIds.add(id);
    for (const id of deleted.deletedProposalIds) deletedProposalIds.add(id);
  }
  return {
    ok: true,
    value: {
      deletedRecordingIds: requestedIds.filter((id) => deletedRecordingIds.has(id)),
      deletedProposalIds: [...deletedProposalIds]
    }
  };
}
