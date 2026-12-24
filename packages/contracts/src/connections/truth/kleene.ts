import type { TruthValue } from "./truth-value.ts";

/** Kleene strong K3 negation: unknown stays unknown. */
export function k3Not(value: TruthValue): TruthValue {
  if (value === "true") return "false";
  if (value === "false") return "true";
  return "unknown";
}

/** Kleene strong K3 conjunction: false dominates unknown. */
export function k3And(left: TruthValue, right: TruthValue): TruthValue {
  if (left === "false" || right === "false") return "false";
  if (left === "true" && right === "true") return "true";
  return "unknown";
}

/** Kleene strong K3 disjunction: true dominates unknown. */
export function k3Or(left: TruthValue, right: TruthValue): TruthValue {
  if (left === "true" || right === "true") return "true";
  if (left === "false" && right === "false") return "false";
  return "unknown";
}

/** Fold K3 conjunction across a sequence of truth values (empty yields "true"). */
export function k3AndAll(values: readonly TruthValue[]): TruthValue {
  let result: TruthValue = "true";
  for (const value of values) {
    result = k3And(result, value);
    if (result === "false") return "false";
  }
  return result;
}

/** Fold K3 disjunction across a sequence of truth values (empty yields "false"). */
export function k3OrAll(values: readonly TruthValue[]): TruthValue {
  let result: TruthValue = "false";
  for (const value of values) {
    result = k3Or(result, value);
    if (result === "true") return "true";
  }
  return result;
}
