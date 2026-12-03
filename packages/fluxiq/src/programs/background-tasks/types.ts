import type { JsonObject } from "../../core/index.ts";

export type BackgroundTaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type BackgroundTaskDefinition = {
  id: string;
  name: string;
  schedule?: string;
  intervalMs?: number;
  nextRunAtMs?: number | null;
  lastRunAtMs?: number;
  queue: string;
  enabled: boolean;
  metadata?: JsonObject;
};

export type BackgroundTaskRun = {
  id: string;
  taskId: string;
  status: BackgroundTaskStatus;
  queuedAtMs: number;
  startedAtMs?: number;
  finishedAtMs?: number;
  error?: string;
  payload?: JsonObject;
};

export type BackgroundTasksSnapshot = {
  tasks: BackgroundTaskDefinition[];
  runs: BackgroundTaskRun[];
  /** How many runs are kept; `runs` is the newest of them. */
  runsTotal?: number;
  scheduler: {
    running: boolean;
    pollIntervalMs: number;
    startedAtMs?: number;
  };
};
