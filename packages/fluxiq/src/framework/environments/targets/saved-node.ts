import type { EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeIdentityRecord } from "../../../runtime/environment-nodes/index.ts";

/**
 * A node parameter as a saved step holds it: the target's identity record
 * (`{ attributes }`), never its id and never a secret. Anything else under a
 * node parameter is not a saved target.
 */
export function environmentSavedNode(value: unknown): EnvironmentNodeIdentityRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "attributes") return undefined;
  const attributes = (value as { attributes: unknown }).attributes;
  if (typeof attributes !== "object" || attributes === null || Array.isArray(attributes)) return undefined;
  return { attributes: attributes as EnvironmentNodeAttributeMap };
}
