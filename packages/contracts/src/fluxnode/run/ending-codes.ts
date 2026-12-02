// Why a FluxNode run ended `failed` (its `endingCode`): the ways a run can end in failure rather than as a result, a
// stop, a wait or a spent budget. Each is said in plain words beside it in the result's `endingCause`.

/**
 * - `offline_engine_failed`: the Flow has recordings and the offline engine could not run it on them;
 * - `pipeline_failed`: a pipeline step could not go on;
 * - `run_failed`: Core could not carry the run out.
 */
export const FLUXNODE_RUN_ENDING_CODES = Object.freeze(["offline_engine_failed", "pipeline_failed", "run_failed"] as const);

export type FluxNodeRunEndingCode = (typeof FLUXNODE_RUN_ENDING_CODES)[number];
