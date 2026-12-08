import type { SettingDefinition } from "@fluxiq/contracts/settings";

/** Room kept back on every host of a pool, in bytes and CPUs. */
export type ServerComputeReserve = { memoryBytes: number; cpus: number; diskBytes: number };

/** One pool the operator declares in the settings file; it shows read-only in the panel. */
export type ServerComputePool =
  | { kind: "enrolled"; poolId: string; name: string; tenancy: "one-workspace-per-host" | "shared"; hostReserve: ServerComputeReserve; allowPrivateRanges: string[] }
  | {
    kind: "provisioned";
    poolId: string;
    name: string;
    tenancy: "one-workspace-per-host" | "shared";
    hostReserve: ServerComputeReserve;
    allowPrivateRanges: string[];
    min: number;
    max: number;
    headroom: number;
    quietPeriodMinutes: number;
    machines: { provider: "aws" | "gcp" | "azure" | "fake"; cloudAccountId: string; region: string; machineType: string; diskBytes: number; whenUnneeded: "stop" | "delete" };
  };

type Issue = { path: (string | number)[]; code: string; message: string };
type Node = { _def: Record<string, unknown>; read(value: unknown, path: (string | number)[], issues: Issue[]): unknown };

const POOL_ID = /^[a-z0-9][a-z0-9-]{0,62}$/u;

function issue(issues: Issue[], path: (string | number)[], message: string): undefined {
  issues.push({ path, code: "custom", message });
  return undefined;
}

function text(pattern?: RegExp): Node {
  return {
    _def: { typeName: "ZodString", checks: [{ kind: "min", value: 1 }, ...(pattern === undefined ? [] : [{ kind: "regex", regex: pattern }])] },
    read: (value, path, issues) => {
      if (typeof value !== "string" || value.trim().length === 0) return issue(issues, path, "Expected text");
      if (pattern !== undefined && !pattern.test(value)) return issue(issues, path, `Must match ${pattern.source}`);
      return value.trim();
    }
  };
}

function number(whole: boolean, low: number): Node {
  return {
    _def: { typeName: "ZodNumber", checks: [...(whole ? [{ kind: "int" }] : []), { kind: "min", value: low, inclusive: true }] },
    read: (value, path, issues) => {
      if (typeof value !== "number" || !Number.isFinite(value) || (whole && !Number.isSafeInteger(value))) return issue(issues, path, whole ? "Expected a whole number" : "Expected a number");
      if (value < low) return issue(issues, path, `Must be at least ${low}`);
      return value;
    }
  };
}

function choice(values: readonly string[]): Node {
  return {
    _def: { typeName: "ZodEnum", values: [...values] },
    read: (value, path, issues) => (typeof value === "string" && values.includes(value) ? value : issue(issues, path, `Expected one of ${values.join(", ")}`))
  };
}

function constant(value: string): Node {
  return { _def: { typeName: "ZodLiteral", value }, read: (given, path, issues) => (given === value ? given : issue(issues, path, `Expected "${value}"`)) };
}

function list(item: Node): Node {
  return {
    _def: { typeName: "ZodArray", type: item, minLength: null, maxLength: null },
    read: (value, path, issues) => (Array.isArray(value) ? value.map((entry, index) => item.read(entry, [...path, index], issues)) : issue(issues, path, "Expected a list"))
  };
}

function object(fields: Record<string, Node>): Node {
  return {
    _def: { typeName: "ZodObject", shape: () => fields },
    read: (value, path, issues) => {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return issue(issues, path, "Expected an object");
      const bag = value as Record<string, unknown>;
      for (const name of Object.keys(bag)) if (!(name in fields)) issue(issues, [...path, name], "Is not a pool field");
      return Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, name in bag ? field.read(bag[name], [...path, name], issues) : issue(issues, [...path, name], "Is required")]));
    }
  };
}

const reserve = object({ memoryBytes: number(true, 0), cpus: number(false, 0), diskBytes: number(true, 0) });
const shared = {
  poolId: text(POOL_ID),
  name: text(),
  tenancy: choice(["one-workspace-per-host", "shared"]),
  hostReserve: reserve,
  allowPrivateRanges: list(text())
};
const enrolled = object({ kind: constant("enrolled"), ...shared });
const provisioned = object({
  kind: constant("provisioned"),
  ...shared,
  min: number(true, 0),
  max: number(true, 1),
  headroom: number(true, 0),
  quietPeriodMinutes: number(true, 1),
  machines: object({
    provider: choice(["aws", "gcp", "azure", "fake"]),
    cloudAccountId: text(),
    region: text(),
    machineType: text(),
    diskBytes: number(true, 1),
    whenUnneeded: choice(["stop", "delete"])
  })
});

/**
 * The schema of `server.compute.pools`: the pools an operator declares in the settings file, enrolled
 * (machines people run) or provisioned (machines Core creates in a cloud account). Pool ids are unique,
 * and a provisioned pool's smallest size is at most its largest.
 */
export function serverComputePoolsSchema(): SettingDefinition<ServerComputePool[]>["schema"] {
  const union = { _def: { typeName: "ZodDiscriminatedUnion", options: [enrolled, provisioned] } };
  const schema = {
    _def: { typeName: "ZodArray", type: union, minLength: null, maxLength: null },
    safeParse(value: unknown) {
      const issues: Issue[] = [];
      if (!Array.isArray(value)) return { success: false, error: { issues: [{ path: [], code: "invalid_type", message: "Expected a list of pools" }] } };
      const seen = new Set<unknown>();
      const data = value.map((entry: unknown, index) => {
        const kind = (entry as { kind?: unknown } | null)?.kind;
        const pool = (kind === "provisioned" ? provisioned : enrolled).read(entry, [index], issues) as ServerComputePool;
        if (seen.has(pool.poolId)) issue(issues, [index, "poolId"], "Another pool has this id");
        seen.add(pool.poolId);
        if (pool.kind === "provisioned" && pool.min > pool.max) issue(issues, [index, "min"], "Is more than max");
        return pool;
      });
      return issues.length > 0 ? { success: false, error: { issues } } : { success: true, data };
    }
  };
  return schema as unknown as SettingDefinition<ServerComputePool[]>["schema"];
}
