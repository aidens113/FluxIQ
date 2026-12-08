// Fields no management answer ever carries, however a service view was built: key material, credential state,
// token digests, sealed access keys and secrets. The service's views already omit them; this is the second wall.
const SECRET_KEYS: ReadonlySet<string> = new Set([
  "publickey", "credentialcounter", "credential", "digest", "sealedaccesskey", "accesskey", "secret", "secretaccesskey", "datakey", "privatekey", "password"
]);

/** A copy of `value` with every secret-named field removed at any depth. */
export function withoutSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutSecrets(item)) as T;
  if (typeof value !== "object" || value === null) return value;
  const kept: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (!SECRET_KEYS.has(key.toLowerCase())) kept[key] = withoutSecrets(field);
  }
  return kept as T;
}
