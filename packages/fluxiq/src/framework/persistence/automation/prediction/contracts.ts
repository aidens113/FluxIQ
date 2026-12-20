import type { PredictionStorePort } from "../../../../runtime/next-action-prediction/index.ts";

/** Current persisted document schema version for next-action prediction stores. */
export const PREDICTION_STORE_SCHEMA_VERSION = 1;
/** Subdirectory name under each project root holding per-task prediction documents. */
export const PREDICTION_STORE_FOLDER = "next-action-predictions";

/** Structural path resolver matching `AutomationStudioProjectPaths` without depending on `automation-service`. */
export type PredictionStorePaths = {
  readonly root: string | undefined;
  projectFile(projectId: string, ...parts: string[]): string;
};

/** Persisted per-`(projectId, taskId)` prediction transition document. */
export type PredictionStoreDocument = {
  kind: "next_action_predictions";
  schemaVersion: 1;
  projectId: string;
  taskId: string;
  entries: Record<string, import("../../../../runtime/next-action-prediction/index.ts").PredictionTransitionEntry>;
};

/** Options for constructing a persistent or in-memory next-action prediction store. */
export type NextActionPredictionStoreOptions = {
  readonly paths?: PredictionStorePaths;
  readonly ensureProjectStructure?: (projectId: string) => Promise<void>;
  readonly now?: () => number;
};

/** Persistent prediction transition store implementing the pure runtime `PredictionStorePort`. */
export type NextActionPredictionStore = PredictionStorePort;
