import type { EnvironmentNodeModelFormat } from "./model-format.ts";

/** Whether an attribute is declared to hold another node's `ref` (or a list of them): its `modelFormat` is `node`. */
export function isEnvironmentNodeReference(declaration: { modelFormat?: EnvironmentNodeModelFormat | undefined } | undefined): boolean {
  return declaration?.modelFormat === "node";
}
