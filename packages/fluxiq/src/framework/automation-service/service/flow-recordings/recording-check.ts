import type { AutomationStudioFlowRecording } from "./offline-input.ts";

/** A trace id the project's trace store accepts (its content-owner id rule): the recording's trace is kept under the recording's id. */
const RECORDING_ID = /^[A-Za-z0-9._:-]{1,200}$/u;

/** The recording's row fields, refused with a plain reason when one cannot be kept. */
export function automationStudioFlowRecordingChecked(recording: AutomationStudioFlowRecording): Pick<AutomationStudioFlowRecording, "recordingId" | "attemptId" | "at" | "route" | "place" | "way"> {
  const { recordingId, attemptId, at, route, place, way } = recording;
  if (typeof recordingId !== "string" || !RECORDING_ID.test(recordingId)) throw new Error("A recording's id is 1 to 200 letters, digits, dots, colons, dashes or underscores.");
  if (typeof attemptId !== "string" || !attemptId.trim()) throw new Error("A recording names the attempt that made it.");
  if (typeof at !== "number" || !Number.isFinite(at)) throw new Error("A recording says when it was made, in epoch milliseconds.");
  if (route !== "explore" && route !== "repair") throw new Error("A recording was made exploring or repairing.");
  if (way !== "whole" && way !== "part" && way !== "cut") throw new Error("A recording says how much of its attempt it holds.");
  if (typeof place !== "string") throw new Error("A recording says where it began.");
  return { recordingId, attemptId, at, route, place, way };
}
