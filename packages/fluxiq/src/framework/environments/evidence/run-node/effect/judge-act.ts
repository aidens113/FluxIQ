import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes, matchEnvironmentNode, type EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioEffectCheckResult } from "../../../../../engine/automation/index.ts";
import type { EnvironmentViewStore } from "../../../views/index.ts";
import { environmentLostActEffect } from "./lost-act.ts";
import { environmentNextView } from "./next-view.ts";
import { EnvironmentSelfChanges } from "./self-changes.ts";
import { environmentViewsUnchanged } from "./unchanged.ts";

/** One act as it was made: the session and view it was made in, and its targets' attributes by path. */
export type EnvironmentMadeAct = { sessionId: string; before: EnvironmentView; targets: Readonly<Record<string, EnvironmentNodeAttributeMap>>; lasting: boolean };

/** What an environment's views are judged with. */
type Judged = { store: EnvironmentViewStore; rules: EnvironmentNodeRules };

/** What became of an act whose answer was lost, by the next view its client settles into (`environmentLostActEffect`). */
export async function environmentActLanded({ store, rules }: Judged, act: EnvironmentMadeAct, signal?: AbortSignal): Promise<AutomationStudioEffectCheckResult> {
  const after = await environmentNextView(store, act.sessionId, (view) => view !== act.before, signal);
  return environmentLostActEffect({ rules, mask: EnvironmentSelfChanges.of(store, rules).mask(act.sessionId), before: act.before, after, targets: act.targets, lasting: act.lasting });
}

/**
 * Whether an act its client answered as done changed nothing: the client has
 * sent a settled view since, it says what the view before said, and so does one
 * more look. What the views cannot show is not judged: an act on a node that
 * keeps a secret, and one whose client sent no view since.
 */
export async function environmentActChangedNothing({ store, rules }: Judged, act: EnvironmentMadeAct, signal?: AbortSignal): Promise<boolean> {
  const targets = targetsIn(rules, act);
  if (!act.before.settled || targets === undefined || targets.some((node) => (node.secret ?? []).length > 0)) return false;
  const actedOn = new Set(targets.map(({ ref }) => ref));
  const mask = EnvironmentSelfChanges.of(store, rules).mask(act.sessionId);
  const unchanged = (view: EnvironmentView | undefined): boolean => view !== undefined && view !== act.before && view.settled && environmentViewsUnchanged(rules, mask, act.before, view, actedOn);
  if (!unchanged(store.latest(act.sessionId))) return false;
  return unchanged(await environmentNextView(store, act.sessionId, (view) => !unchanged(view), signal));
}

function targetsIn(rules: EnvironmentNodeRules, act: EnvironmentMadeAct): EnvironmentNode[] | undefined {
  const nodes = environmentViewNodes(act.before);
  const found: EnvironmentNode[] = [];
  for (const attributes of Object.values(act.targets)) {
    const match = matchEnvironmentNode(rules, { attributes }, nodes);
    if (match.status !== "matched") return undefined;
    found.push(match.node);
  }
  return found;
}
