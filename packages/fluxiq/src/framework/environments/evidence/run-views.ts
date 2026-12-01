import { randomBytes } from "node:crypto";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentNodeIds, EnvironmentViewSession, type EnvironmentNodeRules, type EnvironmentNodeShown, type EnvironmentViewFailure, type EnvironmentViewRendering } from "../../../runtime/environment-nodes/index.ts";

/** A node id the model named, checked against what it was shown and against the newest view. */
export type EnvironmentNamedNode = { ok: true; node: EnvironmentNode; shown: EnvironmentNodeShown } | EnvironmentViewFailure;

/** One run's state: its ids, what its model was shown, the view its ids were last assigned to and the view last shown. */
type RunView = { ids: EnvironmentNodeIds; session: EnvironmentViewSession; assigned?: EnvironmentView; presented?: EnvironmentView; idMap: ReadonlyMap<EnvironmentNode, string> };

/** The code of a refusal whose node no longer reads as it did when shown; a caller answering the model shows it the view as it now stands. */
const ENVIRONMENT_NODE_CHANGED_CODE = "environment.node.changed";

/**
 * What the model has been shown in each Flow being built: Core-minted ids that
 * hold for the run (`EnvironmentNodeIds`) and the rendered view they were shown
 * in (`EnvironmentViewSession`). An id resolves only if the model was shown it,
 * its node is still in the newest view, and that node still reads as the model
 * was shown it, hidden exact and unweighted `idFrom` values included
 * (`EnvironmentViewSession.readsDifferently`): otherwise the call is refused,
 * never moved to another target.
 * A node that is gone has its id retired for the rest of the run. A run's maps
 * live until `release` ends the run.
 *
 * Ids are minted under a key held here and nowhere else: 32 random bytes made
 * when the environment is registered, kept in memory in a private field, never
 * written out, logged, sent to a client or shown to a model. Every run of this
 * registration uses it, so a node keeps the same id from one run to the next
 * while the process lives; a restart makes a new key and new ids. Without the
 * key an id reveals nothing of the attribute values it was made from.
 */
export class EnvironmentRunViews {
  private readonly runs = new Map<string, RunView>();
  readonly #idKey: Uint8Array = new Uint8Array(randomBytes(32));

  constructor(private readonly rules: EnvironmentNodeRules) {}

  /** Renders a view for the model; ids it showed before and that are gone are retired. */
  present(scope: { projectId: string; flowId: string }, view: EnvironmentView): EnvironmentViewRendering {
    const run = this.sync(scope, view);
    run.presented = view;
    return run.session.update(view, run.idMap);
  }

  /**
   * A shown id against the newest view: refused when gone, never shown, unknown,
   * no longer reading as it was shown (`environment.node.changed`), or not
   * offering `action`.
   */
  resolve(scope: { projectId: string; flowId: string }, view: EnvironmentView, id: string, action?: string): EnvironmentNamedNode {
    const run = this.sync(scope, view);
    const standing = (named: string) => run.ids.lookup(named).status;
    const shown = run.session.resolve(id, standing, action);
    if (!shown.ok) return shown;
    const current = run.ids.lookup(id);
    if (current.status !== "current") return { ok: false, code: "environment.node.gone", message: `Node ${id} is gone from the environment.` };
    if (run.session.readsDifferently(id, current.node)) {
      return { ok: false, code: ENVIRONMENT_NODE_CHANGED_CODE, message: `Node ${id} has changed since it was shown. Nothing was done; read the view as it stands now and name the node you mean from it.` };
    }
    if (action !== undefined && !(current.node.actions ?? []).includes(action)) {
      return { ok: false, code: "environment.action_not_offered", message: `Node ${id} no longer offers "${action}".` };
    }
    return { ok: true, node: current.node, shown: shown.node };
  }

  /**
   * A range of a collapsed run of the view last presented, with the ids that
   * view was shown with, also after its ids were assigned to a newer view.
   */
  showMore(scope: { projectId: string; flowId: string }, params: unknown): ReturnType<EnvironmentViewSession["showMore"]> {
    const run = this.run(scope);
    const more = run.session.showMore(params);
    if (!more.ok || run.presented === undefined || run.presented === run.assigned) return more;
    return { ...more, text: `The environment has changed since this view was shown; these entries are as it was then.\n${more.text}` };
  }

  /** Ends a run: everything kept for it goes, and a later call starts a new run with nothing shown. */
  release(scope: { projectId: string; flowId: string }): void {
    this.runs.delete(runKey(scope));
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
    const key = runKey(scope);
    let run = this.runs.get(key);
    if (!run) {
      run = { ids: new EnvironmentNodeIds(this.rules, this.#idKey), session: new EnvironmentViewSession({ attributes: this.rules.attributes, identity: this.rules.identity }), idMap: new Map() };
      this.runs.set(key, run);
    }
    return run;
  }
}

function runKey(scope: { projectId: string; flowId: string }): string {
  return `${scope.projectId}\u0000${scope.flowId}`;
}
