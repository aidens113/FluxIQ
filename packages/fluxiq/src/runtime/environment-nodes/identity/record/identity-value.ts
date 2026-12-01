import type { EnvironmentNode, EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeIdentityRecord } from "./record.ts";

/** A live environment node or its saved identity: either side of a comparison. */
export type EnvironmentNodeIdentitySource = EnvironmentNode | EnvironmentNodeIdentityRecord;

/**
 * One attribute of a node or saved identity. An attribute the node marks secret
 * reads as absent, so it is never hashed, recorded or scored.
 */
export function environmentNodeIdentityValue(source: EnvironmentNodeIdentitySource, name: string): EnvironmentNodeAttributeValue | undefined {
  if ("secret" in source && source.secret?.includes(name)) return undefined;
  const attributes = source.attributes as EnvironmentNodeIdentitySource["attributes"] | undefined;
  if (!attributes || !Object.hasOwn(attributes, name)) return undefined;
  const value = attributes[name];
  return value === null ? undefined : value;
}
