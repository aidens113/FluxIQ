import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { FactAtom, FactTerm, TruthValue } from "@fluxiq/contracts/connections";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { Bindings } from "./types.ts";

/** Checks structural equality of two FactTerms. */
export function factTermsEqual(left: FactTerm, right: FactTerm): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "nodeId" && right.kind === "nodeId") {
    return left.nodeId === right.nodeId;
  }
  if (left.kind === "literal" && right.kind === "literal") {
    return left.value === right.value;
  }
  if (left.kind === "variable" && right.kind === "variable") {
    return left.name === right.name && left.valueType === right.valueType;
  }
  return false;
}

/** Deterministic string serialization of a FactTerm for canonical sorting and deduplication. */
export function serializeFactTerm(term: FactTerm): string {
  if (term.kind === "nodeId") return `node:${term.nodeId}`;
  if (term.kind === "variable") {
    return term.valueType !== undefined ? `var:${term.name}:${term.valueType}` : `var:${term.name}`;
  }
  return `lit:${serializeCanonicalJson(term.value)}`;
}

/** Deterministic comparator for two FactTerms. */
export function compareFactTerms(left: FactTerm, right: FactTerm): number {
  return compareCodeUnits(serializeFactTerm(left), serializeFactTerm(right));
}

/** Canonical string key for a ground FactAtom (optionally including truth value). */
export function buildAtomKey(atom: FactAtom, truth?: TruthValue): string {
  const argsKey = atom.args.map(serializeFactTerm).join(",");
  return truth !== undefined ? `${atom.predicate}(${argsKey})=${truth}` : `${atom.predicate}(${argsKey})`;
}

/** Canonicalizes a Bindings map with keys sorted in deterministic code-unit order. */
export function sortBindings(bindings: Bindings): Bindings {
  const sorted: Record<string, FactTerm> = {};
  for (const key of Object.keys(bindings).sort(compareCodeUnits)) {
    const value = bindings[key];
    if (value !== undefined) {
      sorted[key] = value;
    }
  }
  return Object.freeze(sorted);
}

/** Deterministic comparator for two Bindings maps. */
export function compareBindings(left: Bindings, right: Bindings): number {
  const leftKeys = Object.keys(left).sort(compareCodeUnits);
  const rightKeys = Object.keys(right).sort(compareCodeUnits);
  const shared = Math.min(leftKeys.length, rightKeys.length);

  for (let index = 0; index < shared; index += 1) {
    const leftKey = leftKeys[index];
    const rightKey = rightKeys[index];
    if (leftKey === undefined || rightKey === undefined) continue;
    const keyOrder = compareCodeUnits(leftKey, rightKey);
    if (keyOrder !== 0) return keyOrder;
    const leftVal = left[leftKey];
    const rightVal = right[rightKey];
    if (leftVal !== undefined && rightVal !== undefined) {
      const valueOrder = compareFactTerms(leftVal, rightVal);
      if (valueOrder !== 0) return valueOrder;
    }
  }

  return leftKeys.length - rightKeys.length;
}

/** Substitutes bound variables in a single FactTerm. */
export function substituteTerm(term: FactTerm, bindings: Bindings): FactTerm {
  if (term.kind !== "variable") return term;
  return bindings[term.name] ?? term;
}

/** Substitutes bound variables across all arguments of a FactAtom. */
export function substituteAtom(atom: FactAtom, bindings: Bindings): FactAtom {
  return {
    predicate: atom.predicate,
    args: atom.args.map((arg) => substituteTerm(arg, bindings))
  };
}

/** Returns true when every argument of the FactAtom is ground (no unbound variables). */
export function isGroundAtom(atom: FactAtom): boolean {
  return atom.args.every((arg) => arg.kind !== "variable");
}

/** Checks whether a candidate ground term satisfies an optional variable valueType annotation. */
export function termMatchesValueType(
  term: FactTerm,
  valueType: string | undefined,
  isSubtypeOf: (child: string, ancestor: string) => boolean
): boolean {
  if (valueType === undefined) return true;
  if (valueType === "nodeId") return term.kind === "nodeId";
  if (valueType === "string") return term.kind === "literal" && typeof term.value === "string";
  if (valueType === "number") return term.kind === "literal" && typeof term.value === "number";
  if (valueType === "boolean") return term.kind === "literal" && typeof term.value === "boolean";
  if (term.kind === "literal" && typeof term.value === "string") {
    return isSubtypeOf(term.value, valueType);
  }
  return false;
}
