import type { StatusTone } from "../../../../features/panel-kit";

/** A run's status as a chip: its own word, and the tone that word carries. */
export function describeRunStatus(status: string): { tone: StatusTone; label: string } {
  const label = status.replace(/[_-]/gu, " ");
  const word = status.toLowerCase();
  if (word === "completed" || word === "succeeded" || word === "passed") return { tone: "ok", label };
  if (word === "failed" || word === "error" || word === "errored") return { tone: "danger", label };
  if (word === "running" || word === "started") return { tone: "active", label };
  return { tone: "neutral", label };
}
