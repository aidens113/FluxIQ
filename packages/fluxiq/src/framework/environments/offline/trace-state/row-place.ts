import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityValue, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentCanonicalText } from "./canonical.ts";
import type { EnvironmentSight } from "./sight.ts";

/** A node's place in its view: its parent, how deep it is, and the nodes of its id-forming attributes at its depth just before and after it. */
type Place = { node: EnvironmentNode; parent: Place | undefined; depth: number; id: string; before: Place | undefined; after: Place | undefined };

const placesOf = new WeakMap<EnvironmentNodeRules, WeakMap<EnvironmentSight, ReadonlyMap<EnvironmentNode, Place>>>();

/**
 * The list a target is in one row of, and which part of the row it is, as text two rows of the
 * list share; `null` for a target that is in no list's row. The list is its nearest ancestor with
 * another child holding a node of the same id-forming attributes at the same depth: the "Add" of
 * each row. A row that is itself the target, named by its own text, is like no other row, so it
 * is no part of one: acts on two such rows keep the order they were recorded in.
 */
export function environmentRowPlace(rules: EnvironmentNodeRules, sight: EnvironmentSight, target: EnvironmentNode): string | null {
  const place = placed(rules, sight).get(target);
  if (place === undefined) return null;
  // Of all such nodes, the one just before or after it in the view parts from it lowest.
  const lists = [place.before, place.after].flatMap((other) => (other === undefined ? [] : shared(place, other) ?? []));
  const list = lists.reduce<Place | undefined>((lowest, each) => (lowest === undefined || each.depth > lowest.depth ? each : lowest), undefined);
  return list === undefined ? null : environmentCanonicalText({ list: list.id, depth: place.depth - list.depth, part: place.id });
}

/** The nearest node that holds both of two nodes of one depth; none where they are in two trees of the view. */
function shared(left: Place, right: Place): Place | undefined {
  let [here, there]: [Place | undefined, Place | undefined] = [left, right];
  while (here !== there) [here, there] = [here?.parent, there?.parent];
  return here;
}

function placed(rules: EnvironmentNodeRules, sight: EnvironmentSight): ReadonlyMap<EnvironmentNode, Place> {
  const bySight = placesOf.get(rules) ?? new WeakMap<EnvironmentSight, ReadonlyMap<EnvironmentNode, Place>>();
  placesOf.set(rules, bySight);
  const held = bySight.get(sight);
  if (held !== undefined) return held;
  const places = new Map<EnvironmentNode, Place>();
  const latest = new Map<string, Place>();
  const pending: { node: EnvironmentNode; parent: Place | undefined }[] = sight.view.nodes.map((node) => ({ node, parent: undefined })).reverse();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, parent } = next;
    const depth = parent === undefined ? 0 : parent.depth + 1;
    const id = idOf(rules, node);
    const alike = `${depth}\n${id}`;
    const before = latest.get(alike);
    const place: Place = { node, parent, depth, id, before, after: undefined };
    if (before !== undefined) before.after = place;
    latest.set(alike, place);
    places.set(node, place);
    const children = node.children ?? [];
    for (let at = children.length - 1; at >= 0; at -= 1) pending.push({ node: children[at]!, parent: place });
  }
  bySight.set(sight, places);
  return places;
}

function idOf(rules: EnvironmentNodeRules, node: EnvironmentNode): string {
  return environmentCanonicalText(rules.identity.idFrom.map((name) => environmentNodeIdentityValue(node, name) ?? null));
}
