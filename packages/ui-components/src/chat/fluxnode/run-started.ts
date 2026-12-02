// The FluxNode run a turn's answer started, read from the record the transport answered with.

import type { ChatRunStarted } from "../ports/index.ts";

/** `value.run` when it names a run (`run.runId`, and the FluxNode's `name` when it has one); else none. */
export function runStarted(value: unknown): ChatRunStarted | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const run = (value as { run?: unknown }).run;
  if (typeof run !== "object" || run === null) return undefined;
  const { runId, name } = run as { runId?: unknown; name?: unknown };
  if (typeof runId !== "string" || runId === "") return undefined;
  return typeof name === "string" && name !== "" ? { runId, name } : { runId };
}
