import type { EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";

/**
 * What the model was shown of one environment node. `ref` is kept for dispatch and never rendered. `attributes` holds every
 * non-secret attribute, shown or not, but for those that refer to another node: it goes to environment code, never the model.
 * `references` holds what its line said of other nodes, by attribute, as the ids it named. `actions` are the node's own.
 */
export type EnvironmentNodeShown = { id: string; ref: string; attributes: EnvironmentNodeAttributeMap; references?: Readonly<Record<string, readonly string[]>>; actions: readonly string[] };
