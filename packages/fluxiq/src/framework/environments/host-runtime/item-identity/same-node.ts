import { environmentNodeAttributeCompare } from "@fluxiq/contracts/environment-nodes";
import { compareEnvironmentNodeAttribute, environmentNodeIdentityValue, environmentNodeWeightedAttributes, ENVIRONMENT_NODE_COMPARISON_CALIBRATION, type EnvironmentNodeIdentitySource, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentItemSameness } from "./sameness.ts";

/**
 * Whether two identity records are one node, by what the node is and never by
 * where it was. What says which node it is: the attributes its id is made from,
 * and every weighted attribute compared exactly. A place (a path, a box) never
 * does, even one an id is made from. It is stricter than finding a saved target
 * in a view (`matchEnvironmentNode`), because a list's items are alike in all
 * the attributes a score adds up.
 *
 * - `same`: every one of them the saved side has, the other has and agrees on,
 *   and one of them says more than what kind of node it is.
 * - `different`: an exact one differs; or, with no exact one agreeing, one of
 *   the id's plainly does.
 * - `unclear`: anything less, such as a value the other side lacks, or a text
 *   only partly the same. It is neither the node nor proof that the node is gone.
 * - `unidentifiable`: the saved side has nothing to tell the node by.
 */
export function sameEnvironmentNode(rules: EnvironmentNodeRules, saved: EnvironmentNodeIdentitySource, other: EnvironmentNodeIdentitySource): EnvironmentItemSameness {
  const exact: Reading[] = [];
  const forms: Reading[] = [];
  for (const name of identifying(rules)) {
    const value = environmentNodeIdentityValue(saved, name);
    if (value === undefined || value === "") continue;
    const compare = environmentNodeAttributeCompare(rules.attributes[name], value);
    if (compare === "path" || compare === "bounds") continue;
    const said = readingOf(compareEnvironmentNodeAttribute(compare, value, environmentNodeIdentityValue(other, name)));
    (compare === "exact" ? exact : forms).push({ said, kindOnly: compare === "loose" });
  }
  if (![...exact, ...forms].some((reading) => !reading.kindOnly)) return "unidentifiable";
  if (exact.some((reading) => reading.said === "differs")) return "different";
  if (exact.every((reading) => reading.said !== "agrees") && forms.some((reading) => reading.said === "differs")) return "different";
  return [...exact, ...forms].every((reading) => reading.said === "agrees") ? "same" : "unclear";
}

type Reading = { said: "agrees" | "differs" | "unclear"; kindOnly: boolean };

function identifying(rules: EnvironmentNodeRules): Set<string> {
  const exact = environmentNodeWeightedAttributes(rules.attributes).filter(({ declaration }) => declaration.compare === "exact").map(({ name }) => name);
  return new Set([...rules.identity.idFrom, ...exact]);
}

function readingOf(similarity: number | null): Reading["said"] {
  if (similarity === null) return "unclear";
  if (similarity === 1) return "agrees";
  return similarity >= ENVIRONMENT_NODE_COMPARISON_CALIBRATION.matchedAt ? "unclear" : "differs";
}
