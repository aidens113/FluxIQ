/** Actual stored owner metadata. A null run is an independent/session capture. */
export type AutomationStudioDatasetCaptureReadbackOwner = {
  runId: string | null;
  nodeId?: string;
  attemptId?: string;
};
