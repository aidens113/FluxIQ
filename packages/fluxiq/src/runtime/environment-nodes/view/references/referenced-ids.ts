import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeIdOfRef } from "./ids-by-ref.ts";

/** The ids an attribute in the `node` format names, in its own order and once each: its value is a ref or a list of them, and a ref no node of the view has names nothing. */
export function environmentReferencedNodeIds(value: EnvironmentNodeAttributeValue, idOfRef: EnvironmentNodeIdOfRef): string[] {
  const refs = typeof value === "string" ? [value] : Array.isArray(value) ? (value as readonly string[]) : [];
  return [...new Set(refs.flatMap((ref) => idOfRef(ref) ?? []))];
}
