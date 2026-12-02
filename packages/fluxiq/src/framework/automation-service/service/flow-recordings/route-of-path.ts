import type { AutomationStudioTaskAttemptPath } from "@fluxiq/contracts/automation";
import type { AutomationStudioFlowRecording } from "./offline-input.ts";

/**
 * How an attempt that went this way made its recording: exploring (a first attempt, or one that
 * explored on from where the saved Flow stopped) or repairing (a failing step repaired live).
 * Nothing for an attempt whose saved Flow held: it explored nothing, so it adds no recording.
 */
export function automationStudioFlowRecordingRouteOf(path: AutomationStudioTaskAttemptPath): AutomationStudioFlowRecording["route"] | undefined {
  if (path === "explore" || path === "run_flow_then_explore") return "explore";
  if (path === "run_flow_then_repair") return "repair";
  return undefined;
}
