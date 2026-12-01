import type { EnvironmentNodeShown } from "./shown.ts";
import type { EnvironmentViewRun } from "./run.ts";

/** One rendered environment view. Token counts are estimates (UTF-8 bytes / 3), not provider counts. */
export type EnvironmentViewRendering = {
  text: string;
  shown: ReadonlyMap<string, EnvironmentNodeShown>;
  runs: readonly EnvironmentViewRun[];
  estimatedTokens: number;
  allowanceEstimatedTokens: number;
  settled: boolean;
};
