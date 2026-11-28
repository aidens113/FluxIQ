/** Supplied by an authenticated service owner, never by a source capture request. */
export type AutomationStudioDatasetCaptureScope = {
  sessionId: string;
  runId?: string;
  nodeId?: string;
  attemptId?: string;
};
