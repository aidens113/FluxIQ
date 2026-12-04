import type { AgentIterationResult } from "./result.ts";

/**
 * What one agent loop is given. `maxIterations` is a caller's own figure and is optional: absent, the loop has
 * no count of turns and ends only when `iterate` completes (the result, the purse, Stop, or loop detection's
 * decision). `exhausted` belongs to a counted loop only.
 */
export type AgentIterationInput<Result> = {
  iterate(iteration: number): Promise<AgentIterationResult<Result>>;
} & (
  | { maxIterations: number; exhausted(): Result | Promise<Result> }
  | { maxIterations?: undefined; exhausted?: undefined }
);
