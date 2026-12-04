import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeEvidence, environmentNodesContradict, environmentViewNodes, type EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentViewStore } from "../../../views/index.ts";
import { ENVIRONMENT_NO_SELF_CHANGES, type EnvironmentSelfChangeMask } from "./mask.ts";

/** Things of a view seen changing: attributes of nodes, nodes whose children were replaced, and facts of the whole view. */
type Seen = { attributes: Map<string, Set<string>>; children: Set<string>; context: Set<string> };

/** What is kept of one session: its calls now running, the last view kept with nothing done, the newest settled one, what was seen changing once, and what was seen changing again. */
type Watched = { acting: number; last?: EnvironmentView; settled?: EnvironmentView; once: Seen; mask: Seen };

/**
 * What each client's environment changes by itself, learned from the settled
 * views it sends while no call is acting in it. A thing is said to change by
 * itself once it was seen to twice between one call and the next: what answers
 * an act late does so once, and a thing that ticks does so again. Learned per attribute of a
 * node that is otherwise the same one, per fact of the whole view, and per node
 * whose children were replaced in the same number (one that only gained
 * children may be answering an act). A node the client names anew each time is
 * never learned.
 *
 * One per view store. What is kept of a node goes when the node leaves the view,
 * or another stands under its ref, and all of a session when it leaves; nothing
 * is kept for one the store holds no view of.
 */
export class EnvironmentSelfChanges {
  private static readonly byStore = new WeakMap<EnvironmentViewStore, EnvironmentSelfChanges>();
  private readonly sessions = new Map<string, Watched>();

  /** The store's own, learning from its first call on. */
  static of(store: EnvironmentViewStore, rules: EnvironmentNodeRules): EnvironmentSelfChanges {
    const known = EnvironmentSelfChanges.byStore.get(store);
    if (known !== undefined) return known;
    const made = new EnvironmentSelfChanges(store, rules);
    EnvironmentSelfChanges.byStore.set(store, made);
    return made;
  }

  private constructor(private readonly store: EnvironmentViewStore, private readonly rules: EnvironmentNodeRules) {
    for (const sessionId of store.sessions()) {
      const view = store.latest(sessionId);
      if (view !== undefined) this.saw(sessionId, view);
    }
    store.onKept((sessionId, view) => this.saw(sessionId, view));
    store.onLeft((sessionId) => this.sessions.delete(sessionId));
  }

  /** A call acts in the session now: nothing the client sends is its own change until the returned function says the call is over and which view it left. */
  acting(sessionId: string): (left: EnvironmentView | undefined) => void {
    if (this.store.latest(sessionId) === undefined) return () => undefined;
    const watched = this.watched(sessionId);
    watched.acting += 1;
    delete watched.last;
    // What was seen once may be a late answer to the call before; the next call's own late answer must not make it twice.
    watched.once = nothing();
    return (left) => {
      watched.acting -= 1;
      if (watched.acting === 0 && left?.settled === true) watched.last = left;
    };
  }

  mask(sessionId: string): EnvironmentSelfChangeMask {
    return this.sessions.get(sessionId)?.mask ?? ENVIRONMENT_NO_SELF_CHANGES;
  }

  private saw(sessionId: string, view: EnvironmentView): void {
    const watched = this.watched(sessionId);
    const last = watched.last;
    delete watched.last;
    if (!view.settled) return;
    this.forget(watched, view);
    watched.settled = view;
    // A client still at work on something is not idle: what it settles into is where idleness starts again.
    if (watched.acting > 0) return;
    watched.last = view;
    if (last !== undefined) this.learn(watched, last, view);
  }

  /** Lets go of what is no longer in the view: a node that left it, one under whose ref another now stands, and a fact it no longer says. */
  private forget(watched: Watched, view: EnvironmentView): void {
    const { once, mask } = watched;
    const kept = new Set([...once.attributes.keys(), ...once.children, ...mask.attributes.keys(), ...mask.children]);
    if (kept.size > 0) {
      const before = new Map((watched.settled === undefined ? [] : environmentViewNodes(watched.settled)).map((node) => [node.ref, node]));
      const standing = new Map(environmentViewNodes(view).map((node) => [node.ref, node]));
      for (const ref of kept) {
        const was = before.get(ref);
        const now = standing.get(ref);
        if (now !== undefined && (was === undefined || !environmentNodesContradict(environmentNodeEvidence(this.rules, was), environmentNodeEvidence(this.rules, now)))) continue;
        for (const seen of [once, mask]) {
          seen.attributes.delete(ref);
          seen.children.delete(ref);
        }
      }
    }
    for (const seen of [once, mask]) for (const name of seen.context) if (!Object.hasOwn(view.context ?? {}, name)) seen.context.delete(name);
  }

  private learn(watched: Watched, before: EnvironmentView, after: EnvironmentView): void {
    const standing = new Map(environmentViewNodes(before).map((node) => [node.ref, node]));
    for (const node of environmentViewNodes(after)) {
      const was = standing.get(node.ref);
      if (was === undefined) continue;
      const changed = [...new Set([...Object.keys(was.attributes), ...Object.keys(node.attributes)])].filter((name) => JSON.stringify(was.attributes[name]) !== JSON.stringify(node.attributes[name]));
      const swapped = replaced(was.children ?? [], node.children ?? []);
      if (changed.length === 0 && !swapped) continue;
      if (environmentNodesContradict(environmentNodeEvidence(this.rules, was), environmentNodeEvidence(this.rules, node))) continue;
      for (const name of changed) {
        const seen = watched.once.attributes.get(node.ref)?.has(name) === true ? watched.mask : watched.once;
        const names = seen.attributes.get(node.ref) ?? new Set<string>();
        seen.attributes.set(node.ref, names.add(name));
      }
      if (swapped) (watched.once.children.has(node.ref) ? watched.mask : watched.once).children.add(node.ref);
    }
    for (const name of new Set([...Object.keys(before.context ?? {}), ...Object.keys(after.context ?? {})])) {
      if (before.context?.[name] !== after.context?.[name]) (watched.once.context.has(name) ? watched.mask : watched.once).context.add(name);
    }
  }

  private watched(sessionId: string): Watched {
    const known = this.sessions.get(sessionId);
    if (known !== undefined) return known;
    const made: Watched = { acting: 0, once: nothing(), mask: nothing() };
    this.sessions.set(sessionId, made);
    return made;
  }
}

function nothing(): Seen {
  return { attributes: new Map(), children: new Set(), context: new Set() };
}

/** The same number of children, and not all the same ones. */
function replaced(before: readonly EnvironmentNode[], after: readonly EnvironmentNode[]): boolean {
  if (before.length !== after.length) return false;
  const refs = new Set(before.map(({ ref }) => ref));
  return after.some(({ ref }) => !refs.has(ref));
}
