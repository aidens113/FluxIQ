import type { AgentIterationInput } from "./input.ts";

/** The sole iteration driver; decision, cancellation, budget and tool policy are supplied by its caller. */
export async function runAgentIterations<Result>(input: AgentIterationInput<Result>): Promise<Result> {
  for (let iteration = 1; ; iteration += 1) {
    // Only a caller's own count of turns ends the loop here; without one, the iteration's own result does.
    if (input.maxIterations !== undefined && iteration > input.maxIterations) return await input.exhausted();
    const next = await input.iterate(iteration);
    if (next.kind === "complete") return next.result;
  }
}
