import type { EnvironmentViewLine } from "./line.ts";
import { environmentViewRunLine, type PlannedNode, type PlannedRun } from "./plan/index.ts";
import type { EnvironmentViewRun } from "./run.ts";
import type { EnvironmentNodeShown } from "./shown.ts";

export type Layout = { lines: EnvironmentViewLine[]; shown: Map<string, EnvironmentNodeShown>; runs: EnvironmentViewRun[] };

/** Lays planned runs out as lines, each run with as many records as `counts` gives it (by id), else all it has; `runs` are the collapsed ones. */
export function layoutEnvironmentPlan(plan: readonly PlannedRun[], counts: ReadonlyMap<string, number> = new Map()): Layout {
  const out: Layout = { lines: [], shown: new Map(), runs: [] };
  const layNode = ({ line, shown, runs }: PlannedNode): void => {
    out.lines.push(line);
    out.shown.set(shown.id, shown);
    runs.forEach(layRun);
  };
  const layRun = (run: PlannedRun): void => {
    const total = run.nodes.length;
    const count = counts.get(run.id) ?? total;
    for (const record of run.records.slice(0, count)) {
      record.forEach(layNode);
    }
    if (count < total) {
      out.lines.push(environmentViewRunLine(run, count));
      const collapsed: EnvironmentViewRun = { id: run.id, total, shown: { startIndex: 0, endIndexExclusive: count }, records: run.nodes, nodes: run.nodes.flat() };
      if (run.parentId !== undefined) collapsed.parentId = run.parentId;
      out.runs.push(collapsed);
    }
  };
  plan.forEach(layRun);
  return out;
}
