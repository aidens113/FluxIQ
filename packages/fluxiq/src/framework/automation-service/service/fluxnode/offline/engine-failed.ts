// Whether a run's attempt failed because its Flow has recordings and the offline engine could not run it on them (t1114
// I-7; the HARD RULE "the offline engine is never left out"): the build's `flow_bootstrap.offline_engine_failed`, raised
// once the attempt's answer is stored (`../../answer-first/attempt/run-attempt.ts`). Such a run fails with that cause,
// never as a run Core could not carry out (`../run-fluxnode.ts`).

import { parseAutomationStudioFlowBootstrapGenerationError } from "../../../../../runtime/flow-authoring/bootstrap/generation-failure/index.ts";

/** The build's code for this ending, as the run's failed step names it. */
export const FLUXNODE_OFFLINE_ENGINE_FAILED = "flow_bootstrap.offline_engine_failed";

export function fluxNodeOfflineEngineFailed(error: unknown): boolean {
  return parseAutomationStudioFlowBootstrapGenerationError(error)?.code === FLUXNODE_OFFLINE_ENGINE_FAILED;
}
