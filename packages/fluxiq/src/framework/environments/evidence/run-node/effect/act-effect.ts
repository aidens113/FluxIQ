import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentActTargetNodes } from "./act-targets.ts";
import type { EnvironmentActsJudged, EnvironmentMadeAct } from "./judge-act.ts";
import { environmentNextView } from "./next-view.ts";
import { EnvironmentSelfChanges } from "./self-changes.ts";
import { environmentViewsEffect, type EnvironmentActEffect } from "./views-effect.ts";

/**
 * What an act its client answered as done did, as its views show it:
 *
 * - `changed`: a settled view the client has sent since says something else.
 * - `nothing`: it says the same, so does one more look, and the act would have shown.
 * - `unknown`: whether it did anything cannot be told from the views. Its client
 *   has sent no settled view since; a node it was on is not found in the view it
 *   was made in; or the views say the same and it could have shown only where
 *   they change by themselves (`environmentViewsEffect`), or only in what a node
 *   it was on keeps secret.
 *
 * An act on a node that keeps a secret is judged as any other: the views carry a
 * secret's name and never its value (the client drops it, and Core again where
 * the view arrives), so comparing them reads nothing secret, and whatever else
 * they say of the node or around it (another attribute, the secret coming or
 * going, the rest of the view) shows the act as a change. Only views that read
 * the same prove nothing there, since the act may have changed the value alone.
 */
export async function environmentActEffect({ store, rules }: EnvironmentActsJudged, act: EnvironmentMadeAct, signal?: AbortSignal): Promise<EnvironmentActEffect> {
  const targets = environmentActTargetNodes(rules, act.before, act.targets);
  if (!act.before.settled || targets === undefined) return "unknown";
  const actedOn = new Set(targets.map(({ ref }) => ref));
  const withheld = targets.some((node) => (node.secret ?? []).length > 0);
  const mask = EnvironmentSelfChanges.of(store, rules).mask(act.sessionId);
  const did = (view: EnvironmentView | undefined): EnvironmentActEffect | undefined => (view === undefined || view === act.before || !view.settled ? undefined : environmentViewsEffect(rules, mask, act.before, view, actedOn));
  const first = did(store.latest(act.sessionId));
  if (first === undefined || first === "changed") return first ?? "unknown";
  const second = did(await environmentNextView(store, act.sessionId, (view) => did(view) === "changed", signal)) ?? "unknown";
  return second === "nothing" && withheld ? "unknown" : second;
}
