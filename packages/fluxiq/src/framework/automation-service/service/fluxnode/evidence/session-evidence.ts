// The runtime session an attempt ran under, as Core keeps it (t1114 B13): its run detail (summary, action attempts,
// interventions and recovery, route decisions), every action record with its outcome, and every runtime event, read
// page by page to the end through the service's own reads, the same the panel and the Lab read. Nothing is captured
// for it. A read that fails is named in `gaps`; it is never read as an empty session.

import type { FluxNodeEvidenceGap } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import { fluxNodeEvidenceJson } from "./evidence-json.ts";

/** Records asked for per page: the most either read gives. */
const PAGE = 100;

export type FluxNodeSessionEvidence = { runDetail?: JsonObject | undefined; actions: JsonObject[]; runtimeEvents: JsonObject[] };

export async function fluxNodeSessionEvidence(service: Pick<AutomationStudioService, "getFlowRunDetail" | "listFlowRunActions" | "listFlowRunEvents">, at: { projectId: string; runId: string; attemptId: string }, gaps: FluxNodeEvidenceGap[]): Promise<FluxNodeSessionEvidence> {
  const { projectId, runId, attemptId } = at;
  const read: FluxNodeSessionEvidence = { actions: [], runtimeEvents: [] };
  try {
    const detail = await service.getFlowRunDetail(projectId, runId);
    if (detail) read.runDetail = fluxNodeEvidenceJson(detail);
    else gaps.push({ part: "session", attemptId, reason: "Core keeps no run detail for the session this attempt ran under." });
  } catch {
    gaps.push({ part: "session", attemptId, reason: "Core could not read the run detail of the session this attempt ran under." });
  }
  try {
    for (let offset = 0; ; ) {
      const page = await service.listFlowRunActions({ projectId, runId, limit: PAGE, offset });
      read.actions.push(...page.actions.map((action) => fluxNodeEvidenceJson(action)));
      offset += page.actions.length;
      if (page.actions.length < PAGE) break;
    }
  } catch {
    read.actions = [];
    gaps.push({ part: "actions", attemptId, reason: "Core could not read the action records of the session this attempt ran under." });
  }
  try {
    for (let cursor: string | undefined; ; ) {
      const page = await service.listFlowRunEvents({ projectId, runId, limit: PAGE, ...(cursor === undefined ? {} : { cursor }) });
      read.runtimeEvents.push(...page.events.map((event) => fluxNodeEvidenceJson(event)));
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } catch {
    read.runtimeEvents = [];
    gaps.push({ part: "runtime_events", attemptId, reason: "Core could not read the runtime events of the session this attempt ran under." });
  }
  return read;
}
