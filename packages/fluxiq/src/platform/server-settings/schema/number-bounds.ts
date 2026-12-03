import type { SchemaNode } from "./schema-node.ts";

/** A number schema's bounds, both inclusive, and whether it takes whole numbers only. */
export function numberBounds(node: SchemaNode): { whole: boolean; min?: number; max?: number } {
  const checks = node._def.checks ?? [];
  const whole = checks.some(({ kind }) => kind === "int");
  const min = bound(checks.find(({ kind }) => kind === "min"), whole, 1);
  const max = bound(checks.find(({ kind }) => kind === "max"), whole, -1);
  return { whole, ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

function bound(check: { readonly value?: number; readonly inclusive?: boolean } | undefined, whole: boolean, inward: 1 | -1): number | undefined {
  if (check?.value === undefined || check.inclusive !== false) return check?.value;
  // "More than 0" of whole numbers is 1 and up; of any number it has no smallest value, and no setting uses it.
  if (!whole) throw new Error("A setting's bound that leaves out its own value is only read for whole numbers; add it to numberBounds.");
  return check.value + inward;
}
