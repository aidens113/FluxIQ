import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { parseStrictIsoTimestampMs, resolveFormatValid } from "./format-valid.ts";
import type { BuiltinAssertion } from "./text-match.ts";
import type { UnificationContext } from "./types.ts";
import {
  computeNumbersEqual,
  normalizeComputeNumber,
  resolveUnitConvert
} from "./unit-convert.ts";

/** Predicate names handled by the pure deterministic computational built-in dispatcher. */
export const COMPUTE_BUILTIN_PREDICATES: ReadonlySet<string> = new Set([
  "math_eval",
  "unit_convert",
  "temporal_rel",
  "spatial_distance",
  "format_valid"
]);

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function buildFactStep(
  id: string,
  sourceId: string,
  atom: FactAtom,
  truth: TruthValue
): DerivationStep {
  return {
    id,
    kind: "fact",
    sourceId,
    atom,
    truth,
    layer: "l1_global",
    evidenceGrade: "promoted"
  };
}

function asFiniteNumber(term: FactTerm | undefined): number | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "number") return undefined;
  return Number.isFinite(term.value) ? term.value : undefined;
}

function asNonEmptyString(term: FactTerm | undefined): string | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "string") return undefined;
  return term.value.length > 0 ? term.value : undefined;
}

function emitPredicateAssertion(
  atom: FactAtom,
  sourceId: string,
  holds: boolean
): readonly BuiltinAssertion[] {
  const truth: TruthValue = holds ? "true" : "false";
  return [
    {
      id: sourceId,
      atom,
      truth,
      derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, atom, truth)
    }
  ];
}

function emitNumericResultAssertion(
  predicate: string,
  inputArgs: readonly FactTerm[],
  outputTerm: FactTerm,
  computed: number,
  sourcePrefix: string
): readonly BuiltinAssertion[] {
  if (outputTerm.kind === "variable") {
    const groundedAtom: FactAtom = {
      predicate,
      args: [...inputArgs, literalTerm(computed)]
    };
    const sourceId = `${sourcePrefix}:${computed}`;
    return [
      {
        id: sourceId,
        atom: groundedAtom,
        truth: "true",
        derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, "true")
      }
    ];
  }

  const expected = asFiniteNumber(outputTerm);
  if (expected === undefined) return [];
  const truth: TruthValue = computeNumbersEqual(computed, expected) ? "true" : "false";
  const groundedAtom: FactAtom = {
    predicate,
    args: [...inputArgs, outputTerm]
  };
  const sourceId = `${sourcePrefix}:${expected}`;
  return [
    {
      id: sourceId,
      atom: groundedAtom,
      truth,
      derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
    }
  ];
}

function resolveMathComparison(
  op: "gt" | "gte" | "lt" | "lte",
  atom: FactAtom
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 3) return [];
  const a = asFiniteNumber(atom.args[1]);
  const b = asFiniteNumber(atom.args[2]);
  if (a === undefined || b === undefined) return [];

  let holds = false;
  switch (op) {
    case "gt":
      holds = a > b;
      break;
    case "gte":
      holds = a >= b;
      break;
    case "lt":
      holds = a < b;
      break;
    case "lte":
      holds = a <= b;
      break;
  }
  return emitPredicateAssertion(atom, `compute:math_eval:${op}:${a}:${b}`, holds);
}

function resolveWithinTolerance(atom: FactAtom): readonly BuiltinAssertion[] {
  if (atom.args.length !== 4 && atom.args.length !== 5) return [];
  const opTerm = atom.args[0];
  const actualTerm = atom.args[1];
  const targetTerm = atom.args[2];
  const tolTerm = atom.args[3];
  const actual = asFiniteNumber(actualTerm);
  const target = asFiniteNumber(targetTerm);
  const tol = asFiniteNumber(tolTerm);
  if (
    opTerm === undefined ||
    actualTerm === undefined ||
    targetTerm === undefined ||
    tolTerm === undefined ||
    actual === undefined ||
    target === undefined ||
    tol === undefined ||
    tol < 0
  ) {
    return [];
  }

  const diff = normalizeComputeNumber(Math.abs(actual - target));
  if (diff === undefined) return [];
  const within = diff <= tol;

  if (atom.args.length === 4) {
    return emitPredicateAssertion(
      atom,
      `compute:math_eval:within_tolerance:${actual}:${target}:${tol}`,
      within
    );
  }

  const outputTerm = atom.args[4];
  if (outputTerm === undefined) return [];

  const inputArgs: readonly FactTerm[] = [opTerm, actualTerm, targetTerm, tolTerm];
  if (outputTerm.kind === "variable") {
    const groundedAtom: FactAtom = {
      predicate: "math_eval",
      args: [...inputArgs, literalTerm(within)]
    };
    const sourceId = `compute:math_eval:within_tolerance:${actual}:${target}:${tol}:${within}`;
    return [
      {
        id: sourceId,
        atom: groundedAtom,
        truth: "true",
        derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, "true")
      }
    ];
  }

  if (outputTerm.kind === "literal" && typeof outputTerm.value === "boolean") {
    const truth: TruthValue = outputTerm.value === within ? "true" : "false";
    const groundedAtom: FactAtom = {
      predicate: "math_eval",
      args: [...inputArgs, outputTerm]
    };
    const sourceId = `compute:math_eval:within_tolerance:${actual}:${target}:${tol}:${outputTerm.value}`;
    return [
      {
        id: sourceId,
        atom: groundedAtom,
        truth,
        derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
      }
    ];
  }

  return [];
}

function resolveMathUnary(
  op: "abs" | "floor" | "ceil" | "round",
  atom: FactAtom
): readonly BuiltinAssertion[] {
  const aTerm = atom.args[1];
  const a = asFiniteNumber(aTerm);
  if (a === undefined || aTerm === undefined) return [];

  if (op === "round" && atom.args.length === 4) {
    const decTerm = atom.args[2];
    const outTerm = atom.args[3];
    const decimals = asFiniteNumber(decTerm);
    if (
      decTerm === undefined ||
      outTerm === undefined ||
      decimals === undefined ||
      !Number.isInteger(decimals) ||
      decimals < -10 ||
      decimals > 10
    ) {
      return [];
    }
    const raw =
      decimals >= 0
        ? Math.round(a * 10 ** decimals) / 10 ** decimals
        : Math.round(a / 10 ** -decimals) * 10 ** -decimals;
    const computed = normalizeComputeNumber(raw);
    if (computed === undefined) return [];
    return emitNumericResultAssertion(
      "math_eval",
      [atom.args[0] as FactTerm, aTerm, decTerm],
      outTerm,
      computed,
      `compute:math_eval:round:${a}:${decimals}`
    );
  }

  if (atom.args.length !== 3) return [];
  const outTerm = atom.args[2];
  if (outTerm === undefined) return [];

  let raw: number;
  switch (op) {
    case "abs":
      raw = Math.abs(a);
      break;
    case "floor":
      raw = Math.floor(a);
      break;
    case "ceil":
      raw = Math.ceil(a);
      break;
    case "round":
      raw = Math.round(a);
      break;
  }
  const computed = normalizeComputeNumber(raw);
  if (computed === undefined) return [];
  return emitNumericResultAssertion(
    "math_eval",
    [atom.args[0] as FactTerm, aTerm],
    outTerm,
    computed,
    `compute:math_eval:${op}:${a}`
  );
}

function resolveMathBinary(
  op: "add" | "sub" | "mul" | "div" | "mod" | "pow" | "min" | "max" | "ratio" | "percent_of" | "delta",
  atom: FactAtom
): readonly BuiltinAssertion[] {
  if (atom.args.length !== 4) return [];
  const aTerm = atom.args[1];
  const bTerm = atom.args[2];
  const outTerm = atom.args[3];
  const a = asFiniteNumber(aTerm);
  const b = asFiniteNumber(bTerm);
  if (a === undefined || b === undefined || aTerm === undefined || bTerm === undefined || outTerm === undefined) {
    return [];
  }

  let raw: number;
  switch (op) {
    case "add":
      raw = a + b;
      break;
    case "sub":
      raw = a - b;
      break;
    case "mul":
      raw = a * b;
      break;
    case "div":
      if (b === 0) return [];
      raw = a / b;
      break;
    case "mod":
      if (b === 0) return [];
      raw = a % b;
      break;
    case "pow":
      raw = Math.pow(a, b);
      break;
    case "min":
      raw = Math.min(a, b);
      break;
    case "max":
      raw = Math.max(a, b);
      break;
    case "ratio":
      if (b === 0) return [];
      raw = a / b;
      break;
    case "percent_of":
      raw = (a / 100) * b;
      break;
    case "delta":
      raw = a - b;
      break;
  }

  const computed = normalizeComputeNumber(raw);
  if (computed === undefined) return [];
  return emitNumericResultAssertion(
    "math_eval",
    [atom.args[0] as FactTerm, aTerm, bTerm],
    outTerm,
    computed,
    `compute:math_eval:${op}:${a}:${b}`
  );
}

function resolveMathEval(atom: FactAtom): readonly BuiltinAssertion[] {
  const op = asNonEmptyString(atom.args[0]);
  if (op === undefined) return [];

  switch (op) {
    case "abs":
    case "floor":
    case "ceil":
    case "round":
      return resolveMathUnary(op, atom);
    case "add":
    case "sub":
    case "mul":
    case "div":
    case "mod":
    case "pow":
    case "min":
    case "max":
    case "ratio":
    case "percent_of":
    case "delta":
      return resolveMathBinary(op, atom);
    case "within_tolerance":
      return resolveWithinTolerance(atom);
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return resolveMathComparison(op, atom);
    default:
      return [];
  }
}

type TemporalOp =
  | "before"
  | "after"
  | "meets"
  | "met_by"
  | "overlaps"
  | "overlapped_by"
  | "during"
  | "contains_interval"
  | "starts"
  | "started_by"
  | "finishes"
  | "finished_by"
  | "equals"
  | "intersects";

const TEMPORAL_OPS: ReadonlySet<string> = new Set<TemporalOp>([
  "before",
  "after",
  "meets",
  "met_by",
  "overlaps",
  "overlapped_by",
  "during",
  "contains_interval",
  "starts",
  "started_by",
  "finishes",
  "finished_by",
  "equals",
  "intersects"
]);

function parseTemporalEndpoints(
  terms: readonly FactTerm[]
): readonly [number, number, number, number] | undefined {
  if (terms.length !== 4) return undefined;
  const first = terms[0];
  if (first?.kind !== "literal") return undefined;

  if (typeof first.value === "number") {
    const nums: number[] = [];
    for (const term of terms) {
      const value = asFiniteNumber(term);
      if (value === undefined) return undefined;
      nums.push(value);
    }
    return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
  }

  if (typeof first.value === "string") {
    const timestamps: number[] = [];
    for (const term of terms) {
      if (term.kind !== "literal" || typeof term.value !== "string") return undefined;
      const ms = parseStrictIsoTimestampMs(term.value);
      if (ms === undefined) return undefined;
      timestamps.push(ms);
    }
    return [timestamps[0]!, timestamps[1]!, timestamps[2]!, timestamps[3]!];
  }

  return undefined;
}

function evaluateAllenRelation(
  op: TemporalOp,
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  switch (op) {
    case "before":
      return aEnd < bStart;
    case "after":
      return aStart > bEnd;
    case "meets":
      return aEnd === bStart;
    case "met_by":
      return bEnd === aStart;
    case "overlaps":
      return aStart < bStart && bStart < aEnd && aEnd < bEnd;
    case "overlapped_by":
      return bStart < aStart && aStart < bEnd && bEnd < aEnd;
    case "during":
      return bStart < aStart && aEnd < bEnd;
    case "contains_interval":
      return aStart < bStart && bEnd < aEnd;
    case "starts":
      return aStart === bStart && aEnd < bEnd;
    case "started_by":
      return aStart === bStart && bEnd < aEnd;
    case "finishes":
      return aEnd === bEnd && bStart < aStart;
    case "finished_by":
      return aEnd === bEnd && aStart < bStart;
    case "equals":
      return aStart === bStart && aEnd === bEnd;
    case "intersects":
      return aStart <= bEnd && bStart <= aEnd;
  }
}

function resolveTemporalRel(atom: FactAtom): readonly BuiltinAssertion[] {
  if (atom.args.length !== 5) return [];
  const op = asNonEmptyString(atom.args[0]);
  if (op === undefined || !TEMPORAL_OPS.has(op)) return [];

  const t1 = atom.args[1];
  const t2 = atom.args[2];
  const t3 = atom.args[3];
  const t4 = atom.args[4];
  if (t1 === undefined || t2 === undefined || t3 === undefined || t4 === undefined) return [];

  const endpoints = parseTemporalEndpoints([t1, t2, t3, t4]);
  if (endpoints === undefined) return [];
  const [aStart, aEnd, bStart, bEnd] = endpoints;
  if (aStart > aEnd || bStart > bEnd) return [];

  const holds = evaluateAllenRelation(op as TemporalOp, aStart, aEnd, bStart, bEnd);
  return emitPredicateAssertion(
    atom,
    `compute:temporal_rel:${op}:${aStart}:${aEnd}:${bStart}:${bEnd}`,
    holds
  );
}

function resolveSpatialDistance(atom: FactAtom): readonly BuiltinAssertion[] {
  const is2d = atom.args.length === 7;
  const is3d = atom.args.length === 9;
  if (!is2d && !is3d) return [];

  if (is2d) {
    const axTerm = atom.args[0];
    const ayTerm = atom.args[1];
    const bxTerm = atom.args[2];
    const byTerm = atom.args[3];
    const frameATerm = atom.args[4];
    const frameBTerm = atom.args[5];
    const outTerm = atom.args[6];
    const ax = asFiniteNumber(axTerm);
    const ay = asFiniteNumber(ayTerm);
    const bx = asFiniteNumber(bxTerm);
    const by = asFiniteNumber(byTerm);
    const frameA = asNonEmptyString(frameATerm);
    const frameB = asNonEmptyString(frameBTerm);
    if (
      axTerm === undefined ||
      ayTerm === undefined ||
      bxTerm === undefined ||
      byTerm === undefined ||
      frameATerm === undefined ||
      frameBTerm === undefined ||
      outTerm === undefined ||
      ax === undefined ||
      ay === undefined ||
      bx === undefined ||
      by === undefined ||
      frameA === undefined ||
      frameB === undefined
    ) {
      return [];
    }
    if (frameA !== frameB) return [];

    const computed = normalizeComputeNumber(Math.hypot(bx - ax, by - ay));
    if (computed === undefined) return [];
    return emitNumericResultAssertion(
      "spatial_distance",
      [axTerm, ayTerm, bxTerm, byTerm, frameATerm, frameBTerm],
      outTerm,
      computed,
      `compute:spatial_distance:2d:${frameA}:${ax}:${ay}:${bx}:${by}`
    );
  }

  const axTerm = atom.args[0];
  const ayTerm = atom.args[1];
  const azTerm = atom.args[2];
  const bxTerm = atom.args[3];
  const byTerm = atom.args[4];
  const bzTerm = atom.args[5];
  const frameATerm = atom.args[6];
  const frameBTerm = atom.args[7];
  const outTerm = atom.args[8];
  const ax = asFiniteNumber(axTerm);
  const ay = asFiniteNumber(ayTerm);
  const az = asFiniteNumber(azTerm);
  const bx = asFiniteNumber(bxTerm);
  const by = asFiniteNumber(byTerm);
  const bz = asFiniteNumber(bzTerm);
  const frameA = asNonEmptyString(frameATerm);
  const frameB = asNonEmptyString(frameBTerm);
  if (
    axTerm === undefined ||
    ayTerm === undefined ||
    azTerm === undefined ||
    bxTerm === undefined ||
    byTerm === undefined ||
    bzTerm === undefined ||
    frameATerm === undefined ||
    frameBTerm === undefined ||
    outTerm === undefined ||
    ax === undefined ||
    ay === undefined ||
    az === undefined ||
    bx === undefined ||
    by === undefined ||
    bz === undefined ||
    frameA === undefined ||
    frameB === undefined
  ) {
    return [];
  }
  if (frameA !== frameB) return [];

  const computed = normalizeComputeNumber(Math.hypot(bx - ax, by - ay, bz - az));
  if (computed === undefined) return [];
  return emitNumericResultAssertion(
    "spatial_distance",
    [axTerm, ayTerm, azTerm, bxTerm, byTerm, bzTerm, frameATerm, frameBTerm],
    outTerm,
    computed,
    `compute:spatial_distance:3d:${frameA}:${ax}:${ay}:${az}:${bx}:${by}:${bz}`
  );
}

/**
 * Dispatches pure deterministic computational built-ins (`math_eval`, `unit_convert`,
 * `temporal_rel`, `spatial_distance`, `format_valid`) with strict K3 `"unknown"` (`[]`)
 * on domain errors, unbound inputs, or cross-frame/cross-dimension mismatches.
 */
export function resolveComputeBuiltin(
  atom: FactAtom,
  context: UnificationContext
): readonly BuiltinAssertion[] {
  switch (atom.predicate) {
    case "math_eval":
      return resolveMathEval(atom);
    case "unit_convert":
      return resolveUnitConvert(atom, context);
    case "temporal_rel":
      return resolveTemporalRel(atom);
    case "spatial_distance":
      return resolveSpatialDistance(atom);
    case "format_valid":
      return resolveFormatValid(atom);
    default:
      return [];
  }
}
