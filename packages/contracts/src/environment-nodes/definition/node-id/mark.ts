/** The key on a zod definition that marks a schema as an environment node id. Own and enumerable, so `.describe()` and the other copies keep it. */
export const ENVIRONMENT_NODE_ID_MARK = Symbol.for("fluxiq.environmentNodeId");
