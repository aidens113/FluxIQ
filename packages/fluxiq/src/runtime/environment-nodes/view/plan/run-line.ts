import type { EnvironmentViewLine } from "../line.ts";
import type { PlannedRun } from "./planned.ts";
import { environmentViewLineStart } from "../start-of-line.ts";
import { CORE_SHOW_MORE_TOOL_ID } from "../show-more-tool-id.ts";

/** The line after a collapsed run's shown records: how many of how many are shown, and how to see the rest. */
export function environmentViewRunLine(run: PlannedRun, count: number): EnvironmentViewLine {
  const total = run.nodes.length;
  return { key: run.id, text: `${environmentViewLineStart(run.id, run.depth)} ${count} of ${total} similar entries shown. To see more, call ${CORE_SHOW_MORE_TOOL_ID} with run "${run.id}", startIndex ${count} and endIndexExclusive up to ${total}.` };
}
