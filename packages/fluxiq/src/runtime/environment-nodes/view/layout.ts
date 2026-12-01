import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewEntry } from "./entry.ts";
import type { EnvironmentViewRun } from "./run.ts";
import type { EnvironmentNodeShown } from "./shown.ts";
import { CORE_SHOW_MORE_TOOL_ID } from "./show-more-tool-id.ts";
import { ENVIRONMENT_VIEW_MIN_RUN_LENGTH } from "./min-run-length.ts";
import { environmentViewLineText } from "./line-text.ts";

/** A run seen while laying out, collapsed or not. */
export type LaidRun = EnvironmentViewRun & { shownCount: number };

export type Layout = { lines: string[]; shown: Map<string, EnvironmentNodeShown>; runs: LaidRun[] };

/** Lays entries out as lines. `counts` gives how many members each run (by id) shows; `"all"` shows every run whole. */
export function layoutEnvironmentEntries(entries: readonly EnvironmentViewEntry[], ids: ReadonlyMap<EnvironmentNode, string>, attributes: EnvironmentNodeAttributes, counts: ReadonlyMap<string, number> | "all"): Layout {
  const out: Layout = { lines: [], shown: new Map(), runs: [] };
  const idOf = (entry: EnvironmentViewEntry): string => {
    const id = ids.get(entry.node);
    if (id === undefined) throw new Error("An environment node with something to show has no id.");
    return id;
  };
  const emit = (entry: EnvironmentViewEntry, depth: number): void => {
    const id = idOf(entry);
    out.lines.push(environmentViewLineText(id, entry.node, attributes, depth));
    const open: EnvironmentNodeAttributeMap = {};
    for (const [name, value] of Object.entries(entry.node.attributes)) if (!(entry.node.secret ?? []).includes(name)) open[name] = value;
    const shown: EnvironmentNodeShown = { id, ref: entry.node.ref, attributes: open, actions: entry.node.actions ?? [] };
    out.shown.set(id, shown);
    walk(entry.children, depth + 1, id);
  };
  const walk = (siblings: readonly EnvironmentViewEntry[], depth: number, parentId: string | undefined): void => {
    let i = 0;
    while (i < siblings.length) {
      let j = i + 1;
      while (j < siblings.length && siblings[j]!.shape === siblings[i]!.shape) j++;
      const members = siblings.slice(i, j);
      if (members.length < ENVIRONMENT_VIEW_MIN_RUN_LENGTH) {
        emit(siblings[i]!, depth);
      } else {
        const runId = `run-${idOf(members[0]!)}`;
        const wanted = counts === "all" ? members.length : counts.get(runId) ?? members.length;
        const count = Math.max(1, Math.min(members.length, wanted));
        for (let k = 0; k < count; k++) emit(members[k]!, depth);
        if (count < members.length) {
          out.lines.push(`${"  ".repeat(depth)}[${runId}] ${count} of ${members.length} similar entries shown. To see more, call ${CORE_SHOW_MORE_TOOL_ID} with run "${runId}", startIndex ${count} and endIndexExclusive up to ${members.length}.`);
        }
        const run: LaidRun = { id: runId, total: members.length, shown: { startIndex: 0, endIndexExclusive: count }, nodes: members.map((m) => m.node), shownCount: count };
        if (parentId !== undefined) run.parentId = parentId;
        out.runs.push(run);
      }
      i = j;
    }
  };
  walk(entries, 0, undefined);
  return out;
}
