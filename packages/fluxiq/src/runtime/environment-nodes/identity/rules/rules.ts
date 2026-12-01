import type { EnvironmentNodeAttributes, EnvironmentNodeIdentity } from "@fluxiq/contracts/environment-nodes";

/**
 * What the identity engine reads of an environment: its id (hashed into every
 * node id), its attribute declarations (each one's weight and comparison) and
 * its identity (which attributes form an id, and the matching thresholds).
 */
export type EnvironmentNodeRules = {
  environmentId: string;
  attributes: EnvironmentNodeAttributes;
  identity: EnvironmentNodeIdentity;
};
