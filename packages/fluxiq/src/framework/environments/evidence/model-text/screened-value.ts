import { environmentTextHoldsValue, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { environmentWithheld } from "./withheld.ts";

/**
 * A projected value screened by value (the second line of the projection): any
 * text that holds a held value as a whole word or run of words is withheld
 * whole, and so is any object or list holding such a key or number. Nothing is
 * edited in part, so what is left shows neither the value nor where it stood.
 */
export function environmentScreenedValue(value: JsonValue, held: readonly EnvironmentHeldValues[]): JsonValue {
  return screened(value, held);
}

function screened(value: JsonValue, held: readonly EnvironmentHeldValues[]): JsonValue {
  if (typeof value === "string") return holds(value, held) ? environmentWithheld("environment.value_withheld") : value;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    if (value.some((item) => typeof item === "number" && holds(String(item), held))) return environmentWithheld("environment.value_withheld");
    return value.map((item) => screened(item, held));
  }
  const entries = Object.entries(value).filter(([, inner]) => inner !== undefined);
  if (entries.some(([key, inner]) => holds(key, held) || (typeof inner === "number" && holds(String(inner), held)))) return environmentWithheld("environment.value_withheld");
  const out: JsonObject = {};
  for (const [key, inner] of entries) out[key] = screened(inner, held);
  return out;
}

function holds(text: string, held: readonly EnvironmentHeldValues[]): boolean {
  return held.some((values) => environmentTextHoldsValue(text, values));
}
