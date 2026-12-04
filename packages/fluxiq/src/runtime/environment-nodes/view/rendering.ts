import type { EnvironmentViewLine } from "./line.ts";
import type { EnvironmentNodeShown } from "./shown.ts";
import type { EnvironmentViewRun } from "./run.ts";

/** One rendered environment view: its lines, and `text`, the lines' texts joined by line breaks. Token counts are estimates (UTF-8 bytes / 3), not provider counts. */
export type EnvironmentViewRendering = {
  text: string;
  lines: readonly EnvironmentViewLine[];
  shown: ReadonlyMap<string, EnvironmentNodeShown>;
  runs: readonly EnvironmentViewRun[];
  estimatedTokens: number;
  allowanceEstimatedTokens: number;
  settled: boolean;
};
