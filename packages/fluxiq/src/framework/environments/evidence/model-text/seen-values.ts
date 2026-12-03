import type { EnvironmentHeldValues, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewStore } from "../../views/index.ts";
import { EnvironmentFoundValues } from "./found-values.ts";
import type { EnvironmentModelLens } from "./lens.ts";

/**
 * The values of every view a connected client sent, apart by whether the model
 * is shown them: a node's ref and its attributes the environment does not show
 * are hidden (a ref another node's attribute holds among them), its shown
 * attributes and its actions are shown, and so is every fact of the view's
 * `context`, which the model reads whole, so a hidden value the context repeats
 * never withholds the view that says it. A session's
 * values go when it leaves (`EnvironmentViewStore.onLeft`); nothing else ends
 * them, and nothing is counted or timed.
 */
export class EnvironmentSeenValues {
  readonly #sessions = new Map<string, EnvironmentFoundValues>();
  #held: { key: string; values: EnvironmentHeldValues[] } | undefined;

  constructor(private readonly lens: EnvironmentModelLens, store: EnvironmentViewStore) {
    store.onKept((sessionId, view) => this.see(sessionId, view));
    store.onLeft((sessionId) => {
      this.#sessions.delete(sessionId);
    });
  }

  /** The words the model is shown in any view a connected client sent. */
  shownWords(): ReadonlySet<string>[] {
    return [...this.#sessions.values()].map((found) => found.shownWords);
  }

  /**
   * The values text is screened for, of every view a connected client sent,
   * one set per session; a value any of them shows is not held. Made again only
   * when a view arrives or a session leaves.
   */
  held(): EnvironmentHeldValues[] {
    const key = [...this.#sessions].map(([sessionId, found]) => `${sessionId}:${found.changes}`).join("\u0000");
    if (this.#held?.key !== key) {
      const alsoShown = [this.lens.ownWords, ...this.shownWords()];
      this.#held = { key, values: [...this.#sessions.values()].map((found) => found.held(alsoShown)) };
    }
    return this.#held.values;
  }

  private see(sessionId: string, view: EnvironmentView): void {
    let found = this.#sessions.get(sessionId);
    if (!found) {
      found = new EnvironmentFoundValues();
      this.#sessions.set(sessionId, found);
    }
    const shown = new Set(this.lens.shown);
    const into = found;
    const visit = (node: EnvironmentNode): void => {
      into.hide(node.ref);
      const secret = new Set(node.secret ?? []);
      for (const [name, value] of Object.entries(node.attributes ?? {})) {
        if (secret.has(name)) continue;
        if (shown.has(name)) into.show(value);
        else into.hide(value);
      }
      into.show(node.actions ?? []);
      for (const child of node.children ?? []) visit(child);
    };
    into.show(Object.entries(view.context ?? {}));
    for (const node of view.nodes) visit(node);
  }
}
