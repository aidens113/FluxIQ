import type { EnvironmentNodeAttributeDeclaration } from "./declaration.ts";

/** Returns whether a declared attribute is exposed to the symbolic reasoner (default `true`; opt out with `false`). */
export function isAttributeExposedToReasoner(declaration: EnvironmentNodeAttributeDeclaration): boolean {
  return declaration.exposeToReasoner !== false;
}
