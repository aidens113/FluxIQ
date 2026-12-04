import type { PanelRunResult } from "../../automation-studio/fluxnode-runs";

/** What a FluxNode run's ending means to a person, and whether it is good news. None of the four endings is a failure. A wait for a client says which one to connect. */
export type RunEnding = { label: string; tone: string };

export function runEnding(result: Pick<PanelRunResult, "status" | "waitingFor" | "waitingReason">): RunEnding {
  switch (result.status) {
    case "achieved": return { label: "Passed", tone: "ok" };
    case "budget_out": return { label: "Ran out of budget", tone: "warn" };
    case "stopped": return { label: "Stopped", tone: "neutral" };
    case "waiting_for_person": return { label: result.waitingReason === "client" && result.waitingFor ? `Waiting for you. ${result.waitingFor.replace(/\.$/u, "")}` : "Waiting for you", tone: "warn" };
    default: return { label: "Unknown", tone: "neutral" };
  }
}
