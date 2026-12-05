import type { EnvironmentNodeAttributeDeclaration } from "./declaration.ts";

/** Returns whether a declared attribute is shown to the model (default `true`; opt out with `false`). */
export function isEnvironmentNodeAttributeShown(declaration: EnvironmentNodeAttributeDeclaration): boolean {
  return declaration.showToModel !== false;
}
