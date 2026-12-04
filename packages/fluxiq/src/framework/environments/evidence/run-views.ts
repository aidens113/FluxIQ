import { randomBytes } from "node:crypto";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { coreShowMoreParamsSchema, environmentNodeIdsByRef, EnvironmentViewSession, type EnvironmentNodeRules, type EnvironmentNodeShown, type EnvironmentViewFailure, type EnvironmentViewRendering } from "../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioDomainBuildStateBuild } from "../../../runtime/flow-authoring/domain-build-state/index.ts";
import { automationStudioEvidenceBuildScope } from "../../../runtime/llm/index.ts";
import { EnvironmentRunData } from "../data/index.ts";
import { decodeEnvironmentRun, encodeEnvironmentRun, EnvironmentRunIds, EnvironmentRunStore, type EnvironmentDecodedRun, type EnvironmentRunState, type EnvironmentRunStoreFailure, type EnvironmentRunStoreSource } from "./run-views/index.ts";

/** A node id the model named, checked against what it was shown and against the newest view. */
export type EnvironmentNamedNode = { ok: true; node: EnvironmentNode; shown: EnvironmentNodeShown } | EnvironmentViewFailure;

/** The scope a run's views are kept under: one Flow of one project. */
type FlowScope = { projectId: string; flowId: string };

/** The code of a refusal whose node no longer reads as it did when shown; a caller answering the model shows it the view as it now stands. */
const ENVIRONMENT_NODE_CHANGED_CODE = "environment.node.changed";

/**
 * What the model has been shown in each Flow being built: Core-minted ids that
 * hold for the run (`./run-views/ids.ts`, over `EnvironmentNodeIds`) and the
 * rendered view they were shown in (`EnvironmentViewSession`). An id resolves
 * only if the model was shown it, its node is still in the newest view, and
 * that node still reads as the model was shown it, hidden exact and unweighted
 * `idFrom` values included (`EnvironmentViewSession.readsDifferently`):
 * otherwise the call is refused, never moved to another target.
 * A node that is gone has its id retired for the rest of the run. A run's maps
 * live until `release` ends the run, or Core ends the build it ran in
 * (`buildEnded`).
 *
 * Ids are minted under a key: 32 random bytes made when the environment is
 * registered, kept in memory in a private field, never logged, sent to a
 * client or shown to a model. Every run this process starts uses it, so a node
 * keeps the same id from one run to the next while the process lives. Without
 * the key an id reveals nothing of the attribute values it was made from.
 *
 * **Across a host restart** (G18). A run's ids lived in this process alone, so
 * a restarted host refused every id its model held as unknown, which cost a
 * call. So each run that belongs to a build (the evidence build scope Core
 * gives a call) keeps a copy in Core's durable build state as it changes
 * (`./run-views/store.ts`): the key its ids are minted under, every id it gave
 * out, the view its ids were last assigned to and the view last shown with
 * their ids, the ranges of it shown since, in order, and how many reads' rows it
 * gave ids for (`./run-views/encode.ts`).
 * The key is written there and nowhere else: Core's build state holds values
 * it never reads or logs, and removes them when the build ends. A restarted
 * host reads the copy back (`restore`, before a call) when it holds no run
 * for the Flow, and goes on with the same ids: a node it finds again keeps its
 * id, a gone node's id stays retired, and a new node never gets an id the run
 * gave out before (`EnvironmentRunIds.resumed`). A copy that does not read
 * whole restores nothing, and the ids it held are refused, never guessed at.
 * A call's own writes are waited for before it answers (`unsaved`), so an id
 * reaches a model only once the copy that holds it does, and a copy that could
 * not be kept is the call's to record. The run's end drops its copy, and the
 * build's end removes it in Core.
 */
export class EnvironmentRunViews {
  /** The rows each run's reads came back with, owned as its views are. */
  readonly rows = new EnvironmentRunData();
  private readonly runs = new Map<string, EnvironmentRunState>();
  private readonly stored: EnvironmentRunStore | undefined;
  readonly #idKey: Uint8Array = new Uint8Array(randomBytes(32));

  /** `store` gives Core's build state for the environment's domain; without it a run lives in this process alone. */
  constructor(private readonly rules: EnvironmentNodeRules, store?: EnvironmentRunStoreSource) {
    this.stored = store === undefined ? undefined : new EnvironmentRunStore(store);
  }

  /**
   * Before a call: when this process holds no run for the Flow and the call
   * belongs to a build, the run the build's stored copy holds, as a host that
   * restarted left it. A store that fails to read fails the call.
   */
  async restore(scope: FlowScope): Promise<void> {
    const build = buildOf(scope);
    const key = runKey(scope);
    if (this.stored === undefined || build === undefined || this.runs.has(key)) return;
    const stored = await this.stored.read(build);
    if (stored === undefined || this.runs.has(key)) return;
    const decoded = decodeEnvironmentRun(stored);
    if (decoded === undefined) return;
    this.runs.set(key, this.resumed(decoded, build));
    this.rows.resume(scope, decoded.rowsGiven);
  }

  /** Resolves once the stored copy of every run has caught up with it, with each write that failed since (its build and code). */
  settled(): Promise<EnvironmentRunStoreFailure[]> {
    return this.stored?.settled() ?? Promise.resolve([]);
  }

  /** Waits for the writes of the build the call belongs to, and takes the codes of those that failed since it was last asked. */
  async unsaved(scope: FlowScope): Promise<string[]> {
    const build = buildOf(scope);
    return this.stored === undefined || build === undefined ? [] : (await this.stored.settledOf(build)).map((failure) => failure.reason);
  }

  /** Renders a view for the model; ids it showed before and that are gone are retired. */
  present(scope: FlowScope, view: EnvironmentView): EnvironmentViewRendering {
    const run = this.sync(scope, view);
    run.presented = view;
    run.presentedIds = run.idMap;
    run.showings = [];
    const rendering = run.session.update(view, run.idMap);
    this.save(scope, run);
    return rendering;
  }

  /**
   * A shown id against the newest view: refused when gone, never shown, unknown,
   * no longer reading as it was shown (`environment.node.changed`), or not
   * offering `action`.
   */
  resolve(scope: FlowScope, view: EnvironmentView, id: string, action?: string): EnvironmentNamedNode {
    const before = this.runs.get(runKey(scope))?.assigned;
    const run = this.sync(scope, view);
    if (run.assigned !== before) this.save(scope, run);
    const standing = (named: string) => run.ids.lookup(named).status;
    const shown = run.session.resolve(id, standing, action);
    if (!shown.ok) return shown;
    const current = run.ids.lookup(id);
    if (current.status !== "current") return { ok: false, code: "environment.node.gone", message: `Node ${id} is gone from the environment.` };
    if (run.session.readsDifferently(id, current.node, environmentNodeIdsByRef(run.idMap))) {
      return { ok: false, code: ENVIRONMENT_NODE_CHANGED_CODE, message: `Node ${id} has changed since it was shown. Nothing was done; read the view as it stands now and name the node you mean from it.` };
    }
    if (action !== undefined && !(current.node.actions ?? []).includes(action)) {
      return { ok: false, code: "environment.action_not_offered", message: `Node ${id} no longer offers "${action}".` };
    }
    return { ok: true, node: current.node, shown: shown.node };
  }

  /** The node of the newest view an id of this run names, whatever was shown of it and however it reads now; none for one that is gone. */
  standing(scope: FlowScope, view: EnvironmentView, id: string): EnvironmentNode | undefined {
    const before = this.runs.get(runKey(scope))?.assigned;
    const run = this.sync(scope, view);
    if (run.assigned !== before) this.save(scope, run);
    const named = run.ids.lookup(id);
    return named.status === "current" ? named.node : undefined;
  }

  /**
   * A range of a collapsed run of the view last presented, with the ids that
   * view was shown with, also after its ids were assigned to a newer view.
   */
  showMore(scope: FlowScope, params: unknown): ReturnType<EnvironmentViewSession["showMore"]> {
    const run = this.run(scope);
    const more = run.session.showMore(params);
    if (!more.ok) return more;
    const asked = coreShowMoreParamsSchema.safeParse(params);
    if (asked.success) {
      run.showings.push(asked.data);
      this.save(scope, run);
    }
    if (run.presented === undefined || run.presented === run.assigned) return more;
    return { ...more, text: `The environment has changed since this view was shown; these entries are as it was then.\n${more.text}` };
  }

  /** Ends a run: everything kept for it goes, here and in its stored copy, and a later call starts a new run with nothing shown. */
  release(scope: FlowScope): void {
    const key = runKey(scope);
    const run = this.runs.get(key);
    this.runs.delete(key);
    this.rows.release(scope);
    for (const buildId of run?.builds ?? []) this.stored?.drop({ projectId: scope.projectId, flowId: scope.flowId, buildId });
  }

  /**
   * Core ended `build` and removed its values: a run kept for its Flow under
   * that build, and under no other still going, goes from this process too, and
   * so does what was held of the build's writes.
   */
  async buildEnded(build: AutomationStudioDomainBuildStateBuild): Promise<void> {
    const key = runKey(build);
    const builds = this.runs.get(key)?.builds;
    if (builds?.delete(build.buildId) === true && builds.size === 0) {
      this.runs.delete(key);
      this.rows.release(build);
    }
    await this.stored?.ended(build);
  }

  /** Writes the run's copy through under the build the call belongs to, when it belongs to one. */
  private save(scope: FlowScope, run: EnvironmentRunState): void {
    const build = buildOf(scope);
    if (this.stored === undefined || build === undefined) return;
    run.builds.add(build.buildId);
    this.stored.write(build, () => encodeEnvironmentRun(run, this.rules.attributes, this.rows.given(scope)));
  }

  private sync(scope: FlowScope, view: EnvironmentView): EnvironmentRunState {
    const run = this.run(scope);
    if (run.assigned !== view) {
      run.idMap = run.ids.assign(view);
      run.assigned = view;
    }
    return run;
  }

  private run(scope: FlowScope): EnvironmentRunState {
    const key = runKey(scope);
    let run = this.runs.get(key);
    if (!run) {
      run = { ids: new EnvironmentRunIds(this.rules, this.#idKey), session: this.session(), idMap: new Map(), showings: [], builds: new Set() };
      this.runs.set(key, run);
    }
    return run;
  }

  /** The run a stored copy holds: its ids go on from the view last assigned, and its model has been shown what it was shown. */
  private resumed(stored: EnvironmentDecodedRun, build: AutomationStudioDomainBuildStateBuild): EnvironmentRunState {
    const ids = EnvironmentRunIds.resumed(this.rules, stored.key, stored.assigned, stored.given);
    const session = this.session();
    const run: EnvironmentRunState = { ids, session, assigned: stored.assigned.view, idMap: stored.assigned.ids, showings: [], builds: new Set([build.buildId]) };
    if (stored.presented !== undefined) {
      run.presented = stored.presented.view;
      run.presentedIds = stored.presented.ids;
      session.update(stored.presented.view, stored.presented.ids);
      for (const showing of stored.showings) if (session.showMore(showing).ok) run.showings.push(showing);
    }
    return run;
  }

  private session(): EnvironmentViewSession {
    return new EnvironmentViewSession({ attributes: this.rules.attributes, identity: this.rules.identity });
  }
}

function runKey(scope: FlowScope): string {
  return `${scope.projectId}\u0000${scope.flowId}`;
}

/** The build Core says the current call belongs to, when it is one of this Flow's. */
function buildOf(scope: FlowScope): AutomationStudioDomainBuildStateBuild | undefined {
  const frame = automationStudioEvidenceBuildScope();
  if (frame === undefined || frame.projectId !== scope.projectId || frame.flowId !== scope.flowId) return undefined;
  return { projectId: scope.projectId, flowId: scope.flowId, buildId: frame.buildId };
}
