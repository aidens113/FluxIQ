import type { FlowProjectRequest } from "./flow.ts";

/** Authenticated review only. A run id is an assertion, never an access grant. */
export type DatasetCapturePageRequest = FlowProjectRequest & {
  captureId: string;
  cursor?: string | null;
  expectedRunId?: string | null;
};
