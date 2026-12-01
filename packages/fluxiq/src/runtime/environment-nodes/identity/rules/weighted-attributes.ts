import type { EnvironmentNodeAttributeDeclaration, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";

const weighted = new WeakMap<EnvironmentNodeAttributes, ReadonlyArray<{ readonly name: string; readonly weight: number; readonly declaration: EnvironmentNodeAttributeDeclaration }>>();

/**
 * The declared attributes that count toward matching, in declared order: those
 * with a weight above 0. An attribute with no weight, a weight of 0, or no
 * declaration at all is kept in a saved identity but never scored.
 */
export function environmentNodeWeightedAttributes(attributes: EnvironmentNodeAttributes): ReadonlyArray<{ readonly name: string; readonly weight: number; readonly declaration: EnvironmentNodeAttributeDeclaration }> {
  let list = weighted.get(attributes);
  if (!list) {
    list = Object.entries(attributes).flatMap(([name, declaration]) => {
      const weight = declaration.weight ?? 0;
      return weight > 0 && Number.isFinite(weight) ? [{ name, weight, declaration }] : [];
    });
    weighted.set(attributes, list);
  }
  return list;
}
