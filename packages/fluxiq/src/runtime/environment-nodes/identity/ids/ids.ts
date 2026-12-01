import { environmentNodeKeyDigest, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../rules/index.ts";
import { pairEnvironmentNodes, type EnvironmentNodeKeyed } from "./continuity.ts";
import { environmentNodeKeyParts } from "./key-parts.ts";
import { mintEnvironmentNodeId } from "./mint.ts";
import { environmentNodeEvidence } from "./node-evidence.ts";
import { environmentViewNodes } from "./view-nodes.ts";

/** What an id names now: a node of the current view, a node gone from it, or nothing this run gave out. */
export type EnvironmentNodeIdLookup = { status: "current"; node: EnvironmentNode } | { status: "retired" } | { status: "unknown" };

type Assigned = EnvironmentNodeKeyed & { id: string };

/**
 * The ids the model sees for one environment's nodes over one run. Every view
 * passes through `assign`, which keeps the id of each node that is still there,
 * mints one for each new node, and retires the id of each node that is gone, for
 * the rest of the run. Nothing here reads a node's `ref`, and a secret attribute
 * is neither hashed nor kept. A node whose exact or unweighted `idFrom` value
 * now differs from the one its id was kept for is a different node: that id is
 * retired and the node gets a new one (`environmentNodesContradict`).
 *
 * An id is minted under `key`, the secret Core holds for the environment
 * (`EnvironmentRunViews`), so it repeats wherever the same key is used and
 * reveals nothing of its `idFrom` values to anyone without the key. The key is
 * held privately and is never part of what this object answers. The digest
 * that groups nodes sharing a key (`Assigned.key`) never leaves this object.
 */
export class EnvironmentNodeIds {
  readonly rules: EnvironmentNodeRules;
  readonly #key: Uint8Array;
  #previous: Assigned[] = [];
  #current = new Map<string, EnvironmentNode>();
  readonly #retired = new Set<string>();
  readonly #used = new Set<string>();

  constructor(rules: EnvironmentNodeRules, key: Uint8Array) {
    this.rules = rules;
    this.#key = key;
  }

  /** Gives every node in the view's tree its id for this run. */
  assign(view: EnvironmentView): ReadonlyMap<EnvironmentNode, string> {
    const occurrences = new Map<string, number>();
    const keyed = environmentViewNodes(view).map((node) => {
      const parts = environmentNodeKeyParts(this.rules, node);
      const key = environmentNodeKeyDigest(parts);
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      return { node, key, ...environmentNodeEvidence(this.rules, node), parts: occurrence === 0 ? parts : [...parts, `#${String(occurrence)}`] };
    });
    const pairs = pairEnvironmentNodes(this.rules, keyed, this.#previous);
    const ids = new Map<EnvironmentNode, string>();
    const next: Assigned[] = [];
    const current = new Map<string, EnvironmentNode>();
    for (const entry of keyed) {
      const id = pairs.get(entry)?.id ?? this.#mint(entry.parts);
      ids.set(entry.node, id);
      current.set(id, entry.node);
      next.push({ key: entry.key, prepared: entry.prepared, unscored: entry.unscored, id });
    }
    for (const gone of this.#previous) if (!current.has(gone.id)) this.#retired.add(gone.id);
    this.#previous = next;
    this.#current = current;
    return ids;
  }

  /** What an id names in the latest view. */
  lookup(id: string): EnvironmentNodeIdLookup {
    const node = this.#current.get(id);
    if (node) return { status: "current", node };
    return this.#retired.has(id) ? { status: "retired" } : { status: "unknown" };
  }

  #mint(parts: readonly string[]): string {
    const id = mintEnvironmentNodeId(parts, this.#used, this.#key);
    this.#used.add(id);
    return id;
  }
}
