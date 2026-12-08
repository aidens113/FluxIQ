import { isoAt } from "../monitoring";
import type { MonitoringProbeResult } from "../monitoring";

/** One environment record's states and when its record last changed; never its id. */
export type EnvironmentTransitionFact = { desired: string; observed: string; updatedAtMs: number };

/** Records whose desired and observed state have differed for longer than the threshold. */
export function evaluateEnvironmentTransitions(input: { facts: readonly EnvironmentTransitionFact[] | null; nowMs: number; thresholdMs: number }): MonitoringProbeResult {
  if (input.facts === null) return { state: "not-configured" };
  const stuck = input.facts.filter((fact) => fact.desired !== fact.observed && input.nowMs - fact.updatedAtMs > input.thresholdMs);
  if (stuck.length === 0) return { state: "ok" };
  const since = Math.min(...stuck.map((fact) => fact.updatedAtMs));
  return { state: "alerts", alerts: [{ kind: "environment_transition_stuck", severity: "critical", since: isoAt(since), code: "state_differs_too_long", count: stuck.length }] };
}
