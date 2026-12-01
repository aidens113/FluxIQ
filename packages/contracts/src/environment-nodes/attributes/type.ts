import type { EnvironmentNodeAttributeDeclaration } from "./declaration.ts";

/** Every attribute an environment's nodes carry, by name, in the order the model reads them. */
export type EnvironmentNodeAttributes = Record<string, EnvironmentNodeAttributeDeclaration>;
