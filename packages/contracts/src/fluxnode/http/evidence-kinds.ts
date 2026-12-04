// The closed words a run's evidence (`./run-evidence.ts`) says an attempt in: how it went, where it stands, what it
// waits for, what the offline engine said, and which part of the evidence Core could not read.

/**
 * How an attempt went at its task: one live exploration (`explore`); the saved Flow's run, which held (`run_flow`),
 * was repaired live from the page it left (`run_flow_then_repair`), or was carried on by exploring (`run_flow_then_explore`).
 */
export const FLUXNODE_ATTEMPT_ROUTES = Object.freeze(["explore", "run_flow", "run_flow_then_repair", "run_flow_then_explore"] as const);

/** Where an attempt stands. There is no `failed`: an attempt ends with its result, its budget gone, or a person's Stop. */
export const FLUXNODE_ATTEMPT_STATUSES = Object.freeze(["working", "waiting_for_person", "achieved", "budget_out", "stopped_by_person"] as const);

/** What a waiting attempt waits for. */
export const FLUXNODE_ATTEMPT_WAIT_REASONS = Object.freeze(["permission", "person_only_check", "stuck_in_a_loop", "model_key_locked", "client_not_connected", "interrupted"] as const);

/** What the offline engine said of the attempt's draft against its Flow's recordings. */
export const FLUXNODE_ATTEMPT_SIMULATION_VERDICTS = Object.freeze(["passed", "failed", "inconclusive", "not_run"] as const);

/** The parts of a run's evidence, as `gaps` names one Core could not read. */
export const FLUXNODE_EVIDENCE_PARTS = Object.freeze(["attempt", "session", "actions", "runtime_events", "datasets"] as const);
