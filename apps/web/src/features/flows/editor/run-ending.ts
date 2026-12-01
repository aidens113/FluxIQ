/** What a FluxNode run's ending means to a person, and whether it is good news. None of the four endings is a failure. */
export type RunEnding = { label: string; tone: string };

export function runEnding(status: string): RunEnding {
  switch (status) {
    case "achieved": return { label: "Passed", tone: "ok" };
    case "budget_out": return { label: "Ran out of budget", tone: "warn" };
    case "stopped": return { label: "Stopped", tone: "neutral" };
    case "waiting_for_person": return { label: "Waiting for you", tone: "warn" };
    default: return { label: "Unknown", tone: "neutral" };
  }
}
