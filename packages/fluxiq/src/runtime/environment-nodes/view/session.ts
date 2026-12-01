import type { EnvironmentNode, EnvironmentNodeAttributes, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { buildEnvironmentViewEntries } from "./build-entries.ts";
import { layoutEnvironmentEntries } from "./layout.ts";
import { renderEnvironmentView } from "./render.ts";
import type { EnvironmentViewRendering } from "./rendering.ts";
import type { EnvironmentViewRun } from "./run.ts";
import type { EnvironmentNodeShown } from "./shown.ts";
import { coreShowMoreParamsSchema } from "./show-more-params.ts";

export type EnvironmentViewFailure = { ok: false; code: string; message: string };
export type EnvironmentIdStanding = "current" | "retired" | "unknown";

/** What the model has been shown since the last view. Only ids shown here, or in a range asked for since, resolve. */
export class EnvironmentViewSession {
  private shown = new Map<string, EnvironmentNodeShown>();
  private runs = new Map<string, EnvironmentViewRun>();

  /** `attributes` is the definition's attributes table, fixed for the session. */
  constructor(private readonly options: { attributes: EnvironmentNodeAttributes; tokenAllowance?: number }) {}

  /** Renders a new view and forgets what an earlier one showed. */
  update(view: EnvironmentView, ids: ReadonlyMap<EnvironmentNode, string>): EnvironmentViewRendering {
    const rendering = renderEnvironmentView(view, ids, this.options);
    this.shown = new Map(rendering.shown);
    this.runs = new Map(rendering.runs.map((run) => [run.id, run]));
    return rendering;
  }

  /** Shows a range of a collapsed run in full, ids included. `ids` is the id map the current view was rendered with. */
  showMore(params: unknown, ids: ReadonlyMap<EnvironmentNode, string>): { ok: true; text: string; range: { startIndex: number; endIndexExclusive: number }; total: number } | EnvironmentViewFailure {
    const parsed = coreShowMoreParamsSchema.safeParse(params);
    if (!parsed.success) return { ok: false, code: "core.show_more.invalid", message: "Give a run id, a startIndex and an endIndexExclusive." };
    const { run: runId, startIndex, endIndexExclusive } = parsed.data;
    const run = this.runs.get(runId);
    if (!run) return { ok: false, code: "core.show_more.unknown_run", message: `There is no collapsed run "${runId}" in the current view.` };
    if (startIndex >= endIndexExclusive || endIndexExclusive > run.total) {
      return { ok: false, code: "core.show_more.out_of_range", message: `Run "${runId}" has ${run.total} entries; ask for a range inside 0 to ${run.total}.` };
    }
    const layout = layoutEnvironmentEntries(buildEnvironmentViewEntries(run.nodes.slice(startIndex, endIndexExclusive), this.options.attributes), ids, this.options.attributes, "all");
    for (const [id, shown] of layout.shown) this.shown.set(id, shown);
    const range = { startIndex, endIndexExclusive };
    return { ok: true, text: [`Entries ${startIndex} to ${endIndexExclusive} of ${run.total} in run "${runId}":`, ...layout.lines].join("\n"), range, total: run.total };
  }

  /**
   * Accepts only ids the model has been shown that are still current. With `action`, the node must also list it: a call
   * naming an action the node does not offer is refused here, before anything reaches the client.
   */
  resolve(id: string, lookup: (id: string) => EnvironmentIdStanding, action?: string): { ok: true; node: EnvironmentNodeShown } | EnvironmentViewFailure {
    const standing = lookup(id);
    if (standing === "retired") return { ok: false, code: "environment.node.gone", message: `Node ${id} is gone from the environment.` };
    const node = this.shown.get(id);
    if (node) {
      if (action !== undefined && !node.actions.includes(action)) {
        const offered = node.actions.length > 0 ? `It offers: ${node.actions.join(", ")}.` : "It offers no actions.";
        return { ok: false, code: "environment.action_not_offered", message: `Node ${id} does not offer "${action}". ${offered}` };
      }
      return { ok: true, node };
    }
    if (standing === "unknown") return { ok: false, code: "environment.node.unknown", message: `There is no node ${id}.` };
    return { ok: false, code: "environment.node.not_shown", message: `Node ${id} has not been shown. Use an id from the current view, or ask for it with core.show_more.` };
  }
}
