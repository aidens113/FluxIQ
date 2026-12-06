import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentNodeIds, environmentNodeKeyParts, mintEnvironmentNodeId, type EnvironmentNodeIdLookup, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";

/**
 * The ids one run's model is shown, over Core's identity engine
 * (`EnvironmentNodeIds`), which keeps a node's id from view to view. A run
 * this process started shows the engine's own ids. A run another process
 * left (`resumed`, after a host restart) goes on with the ids that process
 * gave out: the engine is given that process's last view again, under the
 * same key, and each id it mints for one of those nodes stands for the id
 * the node had there. A node the engine pairs with one of them keeps that id;
 * a new node keeps the engine's id unless the earlier process already gave it
 * out, and then gets a new one no id given out in the run has. So an id names
 * one node for the whole run, across the restart: an id given out and gone is
 * retired, never handed to another node.
 *
 * The key is held privately; `storedKey` gives it only to the run's own
 * stored copy (`./encode.ts`), never to an answer.
 */
export class EnvironmentRunIds {
  readonly #rules: EnvironmentNodeRules;
  readonly #key: Uint8Array;
  readonly #engine: EnvironmentNodeIds;
  /** The id the model is shown for each id the engine gave. */
  readonly #shownFor = new Map<string, string>();
  /** The engine's id for each id the model is shown. */
  readonly #engineFor = new Map<string, string>();
  /** Every id given out in the run, in this process or the one before it. */
  readonly #given = new Set<string>();
  /** Ids retired before a host restart whose original node attributes are absent from memory. */
  readonly #preRestartRetired = new Set<string>();

  constructor(rules: EnvironmentNodeRules, key: Uint8Array) {
    this.#rules = rules;
    this.#key = key;
    this.#engine = new EnvironmentNodeIds(rules, key);
  }

  /** A run another process left: its last assigned view with each node's id there, and every id it gave out. */
  static resumed(rules: EnvironmentNodeRules, key: Uint8Array, last: { view: EnvironmentView; ids: ReadonlyMap<EnvironmentNode, string> }, given: Iterable<string>): EnvironmentRunIds {
    const run = new EnvironmentRunIds(rules, key);
    for (const id of given) run.#given.add(id);
    const activeBeforeRestart = new Set<string>();
    for (const [node, engineId] of run.#engine.assign(last.view)) {
      const id = last.ids.get(node);
      if (id !== undefined) {
        run.#link(engineId, id);
        activeBeforeRestart.add(id);
      }
    }
    for (const id of run.#given) {
      if (!activeBeforeRestart.has(id)) run.#preRestartRetired.add(id);
    }
    return run;
  }

  /** Gives every node in the view's tree its id for this run. */
  assign(view: EnvironmentView): ReadonlyMap<EnvironmentNode, string> {
    const assigned = [...this.#engine.assign(view).entries()];
    const liveIds = new Set<string>();
    const pending: Array<[EnvironmentNode, string]> = [];
    const ids = new Map<EnvironmentNode, string>();
    // Scope disambiguation to live IDs in the current view (plus pre-restart retired IDs whose attributes aren't in memory)
    // so unmounted identical nodes revisited in a session keep identical short hashes without unbounded suffix growth.
    for (const [node, engineId] of assigned) {
      const shown = this.#shownFor.get(engineId);
      if (shown !== undefined && !liveIds.has(shown)) {
        liveIds.add(shown);
        ids.set(node, shown);
      } else {
        pending.push([node, engineId]);
      }
    }
    for (const [node, engineId] of pending) {
      const id = liveIds.has(engineId) || this.#preRestartRetired.has(engineId)
        ? mintEnvironmentNodeId(
            environmentNodeKeyParts(this.#rules, node),
            { has: (candidate) => liveIds.has(candidate) || this.#preRestartRetired.has(candidate) },
            this.#key
          )
        : engineId;
      liveIds.add(id);
      this.#link(engineId, id);
      ids.set(node, id);
    }
    return ids;
  }

  /** What an id names in the latest view. */
  lookup(id: string): EnvironmentNodeIdLookup {
    const engineId = this.#engineFor.get(id);
    const found = engineId === undefined ? undefined : this.#engine.lookup(engineId);
    if (found !== undefined && found.status !== "unknown") return found;
    return this.#given.has(id) ? { status: "retired" } : { status: "unknown" };
  }

  /** Every id given out in the run. */
  given(): string[] {
    return [...this.#given];
  }

  /** The key, for the run's own stored copy only (`./encode.ts`). */
  storedKey(): Uint8Array {
    return this.#key;
  }

  #link(engineId: string, id: string): void {
    this.#shownFor.set(engineId, id);
    this.#engineFor.set(id, engineId);
    this.#given.add(id);
  }
}
