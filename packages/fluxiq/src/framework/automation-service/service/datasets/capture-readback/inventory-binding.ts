import type { DatasetCaptureInventoryFence } from "../../../../persistence/automation/project/dataset-captures/index.ts";

export type DatasetCaptureInventoryBinding = {
  projectId: string;
  after: DatasetCaptureInventoryFence;
  through: DatasetCaptureInventoryFence;
  position: number;
  runId?: string | null;
};
