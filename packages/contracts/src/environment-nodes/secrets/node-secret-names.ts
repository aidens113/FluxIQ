import { isEnvironmentPlainRecord } from "./plain-record.ts";

/**
 * Which attributes of `record` are secret, when it is an environment node: an
 * object with an `attributes` object and a `secret` list of attribute names.
 * Undefined for anything else. A `secret` that is not a list is malformed and
 * fails toward hiding: a string names one attribute, and anything else marks
 * every attribute of the node. The one reading of `secret` that dropping
 * secret values (`./value-without-secrets.ts`) and finding them
 * (`./secret-values.ts`) share, so the two never disagree on what is secret.
 */
export function environmentNodeSecretNames(record: Record<string, unknown>): ((name: string) => boolean) | undefined {
  const secret = record.secret;
  if (secret === undefined || !isEnvironmentPlainRecord(record.attributes)) return undefined;
  if (Array.isArray(secret)) {
    const names = new Set(secret.filter((name): name is string => typeof name === "string"));
    return (name) => names.has(name);
  }
  return typeof secret === "string" ? (name) => name === secret : () => true;
}

