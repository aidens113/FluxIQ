import type { CommerceRestriction } from "../types.ts";

const NAMES = ["accountId", "restrictionId", "category", "reason", "restrictedBy", "restrictedAtMs", "lift"];
const LIFT = ["liftedBy", "reason", "liftedAtMs"];
const CATEGORIES = new Set(["security", "abuse"]);

/**
 * Validates and copies an operator restriction; malformed or extra fields
 * are refused. Every audited field (who, why, when) is required, for the
 * restriction and for its lift, and a lift never precedes the restriction.
 */
export function validateCommerceRestriction(value: CommerceRestriction): CommerceRestriction {
  exactKeys(value, NAMES);
  for (const name of ["accountId", "restrictionId", "restrictedBy"] as const) identifier(value[name], name);
  if (!CATEGORIES.has(value.category)) invalid("category");
  text(value.reason, "reason");
  timestamp(value.restrictedAtMs, "restrictedAtMs");
  let lift: CommerceRestriction["lift"] = null;
  if (value.lift !== null) {
    exactKeys(value.lift, LIFT);
    identifier(value.lift.liftedBy, "lift.liftedBy");
    text(value.lift.reason, "lift.reason");
    timestamp(value.lift.liftedAtMs, "lift.liftedAtMs");
    if (value.lift.liftedAtMs < value.restrictedAtMs) invalid("lift.interval");
    lift = { liftedBy: value.lift.liftedBy, reason: value.lift.reason, liftedAtMs: value.lift.liftedAtMs };
  }
  return {
    accountId: value.accountId,
    restrictionId: value.restrictionId,
    category: value.category,
    reason: value.reason,
    restrictedBy: value.restrictedBy,
    restrictedAtMs: value.restrictedAtMs,
    lift
  };
}

function exactKeys(value: unknown, names: readonly string[]): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid("object");
  const keys = Object.keys(value);
  if (keys.length !== names.length || keys.some((key) => !names.includes(key))) invalid("fields");
}

function identifier(value: unknown, name: string): void {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value) invalid(name);
}

/** Free text, such as a reason: nonempty once trimmed. */
function text(value: unknown, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) invalid(name);
}

function timestamp(value: unknown, name: string): void {
  if (!Number.isSafeInteger(value) || (value as number) < 0) invalid(name);
}

function invalid(name: string): never {
  throw new TypeError(`Invalid commerce restriction: ${name}`);
}
