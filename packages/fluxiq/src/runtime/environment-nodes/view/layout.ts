import type { EnvironmentViewLine } from "./line.ts";
import { environmentViewRunLine, type PlannedNode, type PlannedRun } from "./plan/index.ts";
import type { EnvironmentViewRun } from "./run.ts";
import type { EnvironmentNodeShown } from "./shown.ts";

export type Layout = { lines: EnvironmentViewLine[]; shown: Map<string, EnvironmentNodeShown>; runs: EnvironmentViewRun[] };

/** What is left to lay out: a run, a node, or the line a collapsed run ends with. */
type Left = { run: PlannedRun } | { node: PlannedNode } | { collapsed: PlannedRun; count: number };

/** Lays planned runs out as lines, each run with as many records as `counts` gives it (by id), else all it has; `runs` are the collapsed ones. */
export function layoutEnvironmentPlan(plan: readonly PlannedRun[], counts: ReadonlyMap<string, number> = new Map()): Layout {
  const out: Layout = { lines: [], shown: new Map(), runs: [] };
  // The next one last: a list rather than calls inside calls, so depth never matters.
  const left: Left[] = [];
  const addRuns = (runs: readonly PlannedRun[]): void => {
    for (let index = runs.length - 1; index >= 0; index -= 1) left.push({ run: runs[index]! });
  };
  addRuns(plan);
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    if ("node" in at) {
      const { line, shown, runs } = at.node;
      out.lines.push(line);
      out.shown.set(shown.id, shown);
      addRuns(runs);
    } else if ("run" in at) {
      const { run } = at;
      const count = counts.get(run.id) ?? run.nodes.length;
      if (count < run.nodes.length) left.push({ collapsed: run, count });
      for (let index = Math.min(count, run.records.length) - 1; index >= 0; index -= 1) {
        const record = run.records[index]!;
        for (let place = record.length - 1; place >= 0; place -= 1) left.push({ node: record[place]! });
      }
    } else {
      const { collapsed: run, count } = at;
      out.lines.push(environmentViewRunLine(run, count));
      const collapsed: EnvironmentViewRun = { id: run.id, total: run.nodes.length, shown: { startIndex: 0, endIndexExclusive: count }, records: run.nodes, nodes: run.nodes.flat() };
      if (run.parentId !== undefined) collapsed.parentId = run.parentId;
      out.runs.push(collapsed);
    }
  }
  return out;
}
