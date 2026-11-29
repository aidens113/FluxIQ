import type { FlowProjectRequest } from "./flow.ts";

/** Project metadata inventory; run filtering never grants project authority. */
export type DatasetCaptureInventoryRequest = FlowProjectRequest & {
  afterCheckpoint?: string | null;
  runId?: string | null;
  cursor?: string | null;
};
