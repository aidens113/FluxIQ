import type { CommercePlanCatalog } from "../../../../../../server/commerce";

/**
 * The configured plan whose grant keys are exactly the keys of the grants in
 * force, or null when none (or several) match. A subscription records grants,
 * not the plan it was bought as, so the name is read back from them.
 */
export function matchPlan(plans: CommercePlanCatalog, grants: readonly { key: string }[]): { id: string; name: string } | null {
  if (grants.length === 0) return null;
  const held = new Set(grants.map((grant) => grant.key));
  const matches = Object.entries(plans).filter(([, plan]) => {
    const keys = new Set(plan.lines.flatMap((line) => line.grants.map((grant) => grant.key)));
    return keys.size === held.size && [...keys].every((key) => held.has(key));
  });
  const [only] = matches;
  return matches.length === 1 && only !== undefined ? { id: only[0], name: only[1].name } : null;
}
