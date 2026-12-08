import type { CommerceUsageEvent } from "./types.ts";

const UNITS = { "dedicated-environment": "ms", storage: "byte-ms" } as const;

const POOL_OWNERS: readonly string[] = ["install", "workspace", "unknown", "none"];

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function nullableIdentifier(value: unknown): value is string | null {
  return value === null || identifier(value);
}

/** Returns the event with only its known fields, in a fixed order, or throws `TypeError` naming what is wrong. */
export function validateCommerceUsageEvent(input: CommerceUsageEvent): CommerceUsageEvent {
  if (input === null || typeof input !== "object") throw new TypeError("Invalid commerce usage event");
  for (const field of ["eventId", "accountId", "workspaceId", "priceVersion", "source"] as const) {
    if (!identifier(input[field])) throw new TypeError(`Invalid commerce usage event ${field}`);
  }
  if (!nullableIdentifier(input.environmentId)) throw new TypeError("Invalid commerce usage event environmentId");
  if (!nullableIdentifier(input.runId)) throw new TypeError("Invalid commerce usage event runId");
  if (!Object.hasOwn(UNITS, input.meter)) throw new TypeError("Invalid commerce usage event meter");
  if (input.unit !== UNITS[input.meter]) throw new TypeError(`Commerce usage meter ${input.meter} is measured in ${UNITS[input.meter]}`);
  if (!Number.isSafeInteger(input.intervalStartMs) || input.intervalStartMs < 0) throw new TypeError("Invalid commerce usage event intervalStartMs");
  if (!Number.isSafeInteger(input.intervalEndMs) || input.intervalEndMs < input.intervalStartMs) throw new TypeError("Invalid commerce usage event intervalEndMs");
  if (input.poolId !== null && !identifier(input.poolId)) throw new TypeError("Invalid commerce usage event poolId");
  if (!POOL_OWNERS.includes(input.poolOwner)) throw new TypeError("Invalid commerce usage event poolOwner");
  if (typeof input.chargeable !== "boolean") throw new TypeError("Invalid commerce usage event chargeable");
  if (input.chargeable && input.poolOwner !== "install") throw new TypeError("Only install compute is chargeable");
  if (!Number.isFinite(input.quantity) || (input.quantity < 0 && input.source !== "adjustment")) throw new TypeError("Invalid commerce usage event quantity");
  return {
    eventId: input.eventId,
    accountId: input.accountId,
    workspaceId: input.workspaceId,
    environmentId: input.environmentId,
    runId: input.runId,
    meter: input.meter,
    unit: input.unit,
    quantity: input.quantity,
    intervalStartMs: input.intervalStartMs,
    intervalEndMs: input.intervalEndMs,
    priceVersion: input.priceVersion,
    source: input.source,
    poolId: input.poolId,
    poolOwner: input.poolOwner,
    chargeable: input.chargeable
  };
}
