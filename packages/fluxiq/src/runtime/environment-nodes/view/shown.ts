import type { EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";

/**
 * What the model was shown of one environment node. `ref` is kept for dispatch and never rendered. `attributes` holds every
 * non-secret attribute, shown or not: it goes to environment code, never the model. `actions` are the node's own.
 */
export type EnvironmentNodeShown = { id: string; ref: string; attributes: EnvironmentNodeAttributeMap; actions: readonly string[] };
