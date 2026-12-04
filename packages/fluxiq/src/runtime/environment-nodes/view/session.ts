import { isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributes, type EnvironmentNodeIdentity, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeEvidence, environmentNodesContradict } from "../identity/index.ts";
import { buildEnvironmentViewEntries } from "./build-entries.ts";
import { formatEnvironmentAttributeValue } from "./format-attribute-value.ts";
import { layoutEnvironmentPlan } from "./layout.ts";
import { planEnvironmentEntries } from "./plan/index.ts";
import { environmentNodeIdsByRef, shownEnvironmentNodeReferences, type EnvironmentNodeIdOfRef } from "./references/index.ts";
import { renderEnvironmentView } from "./render.ts";
import type { EnvironmentViewRendering } from "./rendering.ts";
import type { EnvironmentViewRun } from "./run.ts";
import { shownEnvironmentAttributes } from "./shown-attributes.ts";
import type { EnvironmentNodeShown } from "./shown.ts";
import { coreShowMoreParamsSchema } from "./show-more-params.ts";
import { CORE_SHOW_MORE_TOOL_ID } from "./show-more-tool-id.ts";

export type EnvironmentViewFailure = { ok: false; code: string; message: string };
export type EnvironmentIdStanding = "current" | "retired" | "unknown";
/** A range of one collapsed run, laid out whole. */
export type EnvironmentViewRange = { ok: true; text: string; range: { startIndex: number; endIndexExclusive: number }; total: number };

/**
 * What has been shown since the last view. Only ids shown here, or in a range
 * asked for since, resolve. The id map a view was rendered with stays with it, so
 * a range of one of its collapsed runs is laid out with the ids it was shown
 * with, whatever views those ids have been assigned to since.
 */
export class EnvironmentViewSession {
  private shown = new Map<string, EnvironmentNodeShown>();
  private runs = new Map<string, EnvironmentViewRun>();
  private ids: ReadonlyMap<EnvironmentNode, string> = new Map();
  private idOfRef: EnvironmentNodeIdOfRef = () => undefined;

  /**
   * `attributes` is the definition's attributes table, fixed for the session; `identity` its identity, whose `idFrom`
   * attributes with no weight are compared too when a node is held against what was shown (`readsDifferently`).
   */
  constructor(private readonly options: { attributes: EnvironmentNodeAttributes; identity?: EnvironmentNodeIdentity; tokenAllowance?: number }) {}

  /** Renders a new view and forgets what an earlier one showed. Nodes marked hidden get no line, so their ids do not resolve. */
  update(view: EnvironmentView, ids: ReadonlyMap<EnvironmentNode, string>): EnvironmentViewRendering {
    const idOfRef = environmentNodeIdsByRef(ids);
    const rendering = renderEnvironmentView(view, ids, { ...this.options, idOfRef });
    this.shown = new Map(rendering.shown);
    this.runs = new Map(rendering.runs.map((run) => [run.id, run]));
    this.ids = ids;
    this.idOfRef = idOfRef;
    return rendering;
  }

  /** Shows a range of a collapsed run of the last rendered view in full, with the ids that view was rendered with. */
  showMore(params: unknown): EnvironmentViewRange | EnvironmentViewFailure {
    const parsed = coreShowMoreParamsSchema.safeParse(params);
    if (!parsed.success) return { ok: false, code: "core.show_more.invalid", message: "Give a run id, a startIndex and an endIndexExclusive." };
    const { run: runId, startIndex, endIndexExclusive } = parsed.data;
    const run = this.runs.get(runId);
    if (!run) return { ok: false, code: "core.show_more.unknown_run", message: `There is no collapsed run "${runId}" in the current view.` };
    if (startIndex >= endIndexExclusive || endIndexExclusive > run.total) {
      return { ok: false, code: "core.show_more.out_of_range", message: `Run "${runId}" has ${run.total} entries; ask for a range inside 0 to ${run.total}.` };
    }
    const entries = buildEnvironmentViewEntries(run.records.slice(startIndex, endIndexExclusive).flat(), this.options.attributes, this.idOfRef);
    const layout = layoutEnvironmentPlan(planEnvironmentEntries(entries, { ids: this.ids, attributes: this.options.attributes, idOfRef: this.idOfRef }));
    for (const [id, shown] of layout.shown) this.shown.set(id, shown);
    const range = { startIndex, endIndexExclusive };
    return { ok: true, text: [`Entries ${startIndex} to ${endIndexExclusive} of ${run.total} in run "${runId}":`, ...layout.lines.map((line) => line.text)].join("\n"), range, total: run.total };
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
    return { ok: false, code: "environment.node.not_shown", message: `Node ${id} has not been shown. Use an id from the current view or ask for it with ${CORE_SHOW_MORE_TOOL_ID}.` };
  }

  /**
   * Whether `node` reads differently from what the model was shown under `id`: any attribute shown to the model,
   * written as the model read it, differs, appears or is gone, its references to other nodes as the ids they name
   * (`idOfRef` reads the refs of the view `node` is in); or the two are told apart by the environment itself, shown or
   * not (`environmentNodesContradict`: a weighted attribute compared exactly, or an `idFrom` attribute with no weight,
   * holds another value on both sides). An id never shown here reads as changed.
   */
  readsDifferently(id: string, node: EnvironmentNode, idOfRef: EnvironmentNodeIdOfRef = () => undefined): boolean {
    const shown = this.shown.get(id);
    if (!shown) return true;
    const { attributes } = this.options;
    // What the model was shown already leaves out every attribute that node marked secret.
    const before: EnvironmentNode = { ref: shown.ref, attributes: shown.attributes };
    const read = (of: EnvironmentNode) =>
      shownEnvironmentAttributes(of, attributes).flatMap(({ name, value }) => (isEnvironmentNodeReference(attributes[name]) ? [] : [[name, formatEnvironmentAttributeValue(value, attributes[name]?.modelFormat ?? "named")]]));
    if (JSON.stringify(read(before)) !== JSON.stringify(read(node))) return true;
    if (JSON.stringify(shown.references ?? {}) !== JSON.stringify(shownEnvironmentNodeReferences(node, attributes, idOfRef))) return true;
    const rules = { attributes, identity: this.options.identity ?? { idFrom: [] } };
    return environmentNodesContradict(environmentNodeEvidence(rules, before), environmentNodeEvidence(rules, node));
  }
}
