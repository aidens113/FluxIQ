import { environmentNodeAttributeCompare, type EnvironmentNode, type EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";

/** What of a node an act could change and a view would say: everything but where it stands and is drawn, unless the model is shown that too. */
export const environmentNodeReading = Object.freeze({
  /** Whether one attribute of it counts. */
  counts(rules: Pick<EnvironmentNodeRules, "attributes">, name: string, value: EnvironmentNodeAttributeValue | undefined): boolean {
    const declaration = Object.hasOwn(rules.attributes, name) ? rules.attributes[name] : undefined;
    if (value === undefined || (declaration !== undefined && declaration.showToModel !== false)) return true;
    const compare = environmentNodeAttributeCompare(declaration, value);
    return compare !== "bounds" && compare !== "path";
  },
  /** All of it, as one text. */
  of(rules: Pick<EnvironmentNodeRules, "attributes">, node: EnvironmentNode): string {
    const attributes = Object.entries(node.attributes).filter(([name, value]) => environmentNodeReading.counts(rules, name, value));
    return JSON.stringify([attributes.sort(([left], [right]) => (left < right ? -1 : 1)), [...(node.actions ?? [])].sort(), node.hidden === true, [...(node.secret ?? [])].sort()]);
  }
});
