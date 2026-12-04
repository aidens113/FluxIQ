import type { AutomationStudioAttemptActNodeEvidence } from "../../../../runtime/answer-first/act-record/index.ts";
import { canonicalEnvironmentNodeKeyValue, environmentNodeIdentityValue, environmentNodeWeightedAttributes, prepareEnvironmentNodeIdentity, type EnvironmentNodeIdentityRecord, type EnvironmentNodeRules, type PreparedEnvironmentNodeIdentity } from "../../../../runtime/environment-nodes/index.ts";
import { environmentUncountedText } from "./uncounted-text.ts";

type Prepared = PreparedEnvironmentNodeIdentity extends ReadonlyMap<string, infer Value> ? Value : never;

/**
 * What says which node a saved node is, place apart: each weighted attribute as it
 * is compared, but one compared as a path or a box, which is where the node stands
 * and reads otherwise when it moves; and each `idFrom` attribute with no weight. A
 * text with a figure in it says itself without its counts and prices too
 * (`environmentUncountedText`), since a control's label may carry either. A
 * state weighs nothing, and a secret is not in a record. A node with nothing else
 * is told by where it stands.
 */
export function environmentActNodeEvidence(rules: EnvironmentNodeRules, record: EnvironmentNodeIdentityRecord): AutomationStudioAttemptActNodeEvidence {
  const evidence: Record<string, { text: string; exact?: true; uncounted?: string }> = {};
  const prepared = prepareEnvironmentNodeIdentity(rules, record);
  for (const [name, value] of prepared) {
    const text = comparedText(value);
    if (text === undefined) continue;
    const uncounted = value.compare === "text" ? environmentUncountedText(text) : text;
    evidence[name] = { text, ...(value.compare === "exact" ? { exact: true as const } : {}), ...(uncounted === text ? {} : { uncounted }) };
  }
  const weighted = environmentNodeWeightedAttributes(rules.attributes);
  for (const name of rules.identity.idFrom) {
    const value = weighted.some((attribute) => attribute.name === name) ? undefined : environmentNodeIdentityValue(record, name);
    if (value !== undefined) evidence[name] = { text: canonicalEnvironmentNodeKeyValue(value), exact: true };
  }
  if (Object.keys(evidence).length > 0) return evidence;
  // Nothing but where it stands says which node it is, so that does.
  return Object.fromEntries([...prepared].map(([name, value]) => [name, { text: value.compare === "path" ? value.trimmed : JSON.stringify(value) }]));
}

/** A prepared value as one text; none for a place. */
function comparedText(value: Prepared): string | undefined {
  if (value.compare === "path" || value.compare === "bounds") return undefined;
  if (value.compare === "set") return JSON.stringify([...value.items].sort());
  if (value.compare === "pairs") return JSON.stringify([...value.held].sort(([one], [other]) => (one < other ? -1 : 1)));
  return value.normalized;
}
