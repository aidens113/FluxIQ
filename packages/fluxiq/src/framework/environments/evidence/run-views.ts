import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentNodeIds, EnvironmentViewSession, type EnvironmentNodeRules, type EnvironmentNodeShown, type EnvironmentViewFailure, type EnvironmentViewRendering } from "../../../runtime/environment-nodes/index.ts";

/** A node id the model named, checked against what it was shown and against the newest view. */
export type EnvironmentNamedNode = { ok: true; node: EnvironmentNode; shown: EnvironmentNodeShown } | EnvironmentViewFailure;

type RunView = { ids: EnvironmentNodeIds; session: EnvironmentViewSession; assigned?: EnvironmentView; idMap: ReadonlyMap<EnvironmentNode, string> };

/**
 * What the model has been shown in each Flow being built: Core-minted ids that
 * hold for the run (`EnvironmentNodeIds`) and the rendered view they were shown
 * in (`EnvironmentViewSession`). An id resolves only if the model was shown it
 * and its node is still in the newest view; a node that is gone has its id
 * retired for the rest of the run.
 */
export class EnvironmentRunViews {
  private readonly runs = new Map<string, RunView>();

  constructor(private readonly rules: EnvironmentNodeRules) {}

  /** Renders a view for the model; ids it showed before and that are gone are retired. */
  present(scope: { projectId: string; flowId: string }, view: EnvironmentView): EnvironmentViewRendering {
    const run = this.sync(scope, view);
    return run.session.update(view, run.idMap);
  }

  /** A shown id against the newest view: refused when gone, never shown, unknown, or not offering `action`. */
  resolve(scope: { projectId: string; flowId: string }, view: EnvironmentView, id: string, action?: string): EnvironmentNamedNode {
    const run = this.sync(scope, view);
    const standing = (named: string) => run.ids.lookup(named).status;
    const shown = run.session.resolve(id, standing, action);
    if (!shown.ok) return shown;
    const current = run.ids.lookup(id);
    if (current.status !== "current") return { ok: false, code: "environment.node.gone", message: `Node ${id} is gone from the environment.` };
    if (action !== undefined && !(current.node.actions ?? []).includes(action)) {
      return { ok: false, code: "environment.action_not_offered", message: `Node ${id} no longer offers "${action}".` };
    }
    return { ok: true, node: current.node, shown: shown.node };
  }

  /** A range of a collapsed run of the view last presented. */
  showMore(scope: { projectId: string; flowId: string }, params: unknown): ReturnType<EnvironmentViewSession["showMore"]> {
    const run = this.run(scope);
    return run.session.showMore(params, run.idMap);
  }

  private sync(scope: { projectId: string; flowId: string }, view: EnvironmentView): RunView {
    const run = this.run(scope);
    if (run.assigned !== view) {
      run.idMap = run.ids.assign(view);
      run.assigned = view;
    }
    return run;
  }

  private run(scope: { projectId: string; flowId: string }): RunView {
    const key = `${scope.projectId}\u0000${scope.flowId}`;
    let run = this.runs.get(key);
    if (!run) {
      run = { ids: new EnvironmentNodeIds(this.rules), session: new EnvironmentViewSession({ attributes: this.rules.attributes }), idMap: new Map() };
      this.runs.set(key, run);
    }
    return run;
  }
}
