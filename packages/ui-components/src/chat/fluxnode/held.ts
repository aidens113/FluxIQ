// A bare status row: the run is held for the person (`paused`) after Take over, or working again (`running`) after Hand back.

import type { ClientGatewayActivity } from "fluxiq/ui";
import { rowBase, type FluxNodeActivityContext } from "./row-base.ts";

/** The row for a run's hold state, sorted after `after`, the run's newest event. */
export function fluxNodeHeld(runId: string, phase: "paused" | "running", after: { seq: number; at: number }, context: FluxNodeActivityContext = {}): ClientGatewayActivity {
  return { ...rowBase({ runId, seq: after.seq + 0.25, at: after.at }, context), phase, label: phase === "paused" ? "Held for you" : "Working again" };
}
