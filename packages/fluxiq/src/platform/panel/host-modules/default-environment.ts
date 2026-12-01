import type { Environment } from "@fluxiq/contracts/environment-nodes";

function isEnvironment(value: unknown): value is Environment {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.runtime === "string" &&
    typeof candidate.actions === "object" && candidate.actions !== null &&
    typeof candidate.guidance === "object" && candidate.guidance !== null
  );
}

/**
 * The environment a host module default-exports (`defineEnvironment`'s result),
 * or nothing. Only its outline is recognised here; `registerEnvironment` runs
 * the full definition check on it, so one that is not valid is refused there. A CommonJS module's `module.exports` shows its own `default`
 * export one level down, as it does for the host and platform hooks.
 */
export function defaultEnvironment(namespace: Record<string, unknown>): Environment | null {
  const commonJs = typeof namespace.default === "object" && namespace.default !== null ? (namespace.default as Record<string, unknown>) : {};
  const found = [namespace.default, commonJs.default].find(isEnvironment);
  return found ?? null;
}
