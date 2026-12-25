import type {
  DerivationStep,
  FactAtom,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";
import { MAX_FORMAT_LEN } from "./format-valid.ts";
import type { BuiltinAssertion } from "./text-match.ts";
import { normalizeComputeNumber } from "./unit-convert.ts";

/** Predicate names handled by the deterministic regex-free fuzzy matching built-in. */
export const FUZZY_BUILTIN_PREDICATES: ReadonlySet<string> = new Set(["fuzzy_match"]);

function isWordCode(code: number): boolean {
  if (code >= 48 && code <= 57) return true; // 0-9
  if (code >= 97 && code <= 122) return true; // a-z
  if (code >= 65 && code <= 90) return true; // A-Z
  return code >= 128 && code !== 160;
}

function tokenizeNormalized(text: string): readonly string[] {
  const lowered = text.toLowerCase();
  const tokens: string[] = [];
  let start = -1;

  for (let i = 0; i < lowered.length; i += 1) {
    const code = lowered.charCodeAt(i);
    if (isWordCode(code)) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      tokens.push(lowered.slice(start, i));
      start = -1;
    }
  }
  if (start !== -1) {
    tokens.push(lowered.slice(start));
  }
  return tokens;
}

/**
 * Computes exact Levenshtein distance up to `maxEdits` using a single rolling row and
 * banded early exit. Returns `undefined` when the true distance strictly exceeds `maxEdits`.
 */
export function boundedLevenshteinDistance(
  left: string,
  right: string,
  maxEdits: number
): number | undefined {
  if (maxEdits < 0 || !Number.isFinite(maxEdits)) return undefined;
  const bound = Math.floor(maxEdits);
  if (left === right) return 0;

  let a = left;
  let b = right;
  if (a.length > b.length) {
    a = right;
    b = left;
  }

  const lenA = a.length;
  const lenB = b.length;
  if (lenB - lenA > bound) return undefined;
  if (lenA === 0) return lenB <= bound ? lenB : undefined;

  const inf = bound + 1;
  let prev = new Int32Array(lenA + 1);
  let curr = new Int32Array(lenA + 1);
  for (let j = 0; j <= lenA; j += 1) {
    prev[j] = j <= bound ? j : inf;
  }

  for (let i = 1; i <= lenB; i += 1) {
    const bCode = b.charCodeAt(i - 1);
    const colStart = Math.max(1, i - bound);
    const colEnd = Math.min(lenA, i + bound);

    curr.fill(inf);
    curr[0] = i <= bound ? i : inf;
    let rowMin = curr[0]!;

    for (let j = colStart; j <= colEnd; j += 1) {
      const cost = a.charCodeAt(j - 1) === bCode ? 0 : 1;
      const deletion = prev[j]! + 1;
      const insertion = curr[j - 1]! + 1;
      const substitution = prev[j - 1]! + cost;
      let best = deletion < insertion ? deletion : insertion;
      if (substitution < best) best = substitution;
      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }

    if (rowMin > bound) return undefined;
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  const distance = prev[lenA]!;
  return distance <= bound ? distance : undefined;
}

/**
 * Computes deterministic Jaccard similarity in `[0, 1]` over normalized alphanumeric token sets.
 * Pure JS with zero regex compilation.
 */
export function computeTokenSimilarity(leftText: string, rightText: string): number {
  const leftTokens = tokenizeNormalized(leftText);
  const rightTokens = tokenizeNormalized(rightText);
  if (leftTokens.length === 0 && rightTokens.length === 0) return 1;
  if (leftTokens.length === 0 || rightTokens.length === 0) return 0;

  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  let intersection = 0;
  for (const token of leftSet) {
    if (rightSet.has(token)) intersection += 1;
  }
  const union = leftSet.size + rightSet.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function roundStrength(value: number): number {
  const clamped = value <= 0 ? 0 : value >= 1 ? 1 : value;
  return normalizeComputeNumber(clamped) ?? clamped;
}

function fnv1aHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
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

function asStringLiteral(term: FactTerm | undefined): string | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "string") return undefined;
  return term.value;
}

function asFiniteNumber(term: FactTerm | undefined): number | undefined {
  if (term?.kind !== "literal" || typeof term.value !== "number") return undefined;
  return Number.isFinite(term.value) ? term.value : undefined;
}

/**
 * Resolves pure deterministic `fuzzy_match(textA, textB, maxEditsOrMinSim)`.
 * - `threshold === 0`: exact normalized match.
 * - `0 < threshold < 1`: minimum similarity threshold using `max(normalizedLevenshtein, tokenJaccard)`.
 * - integer `threshold >= 1`: maximum bounded Levenshtein edit distance on normalized text.
 * Fails closed to K3 `"unknown"` (`[]`) on oversized inputs (`> MAX_FORMAT_LEN`), unbound variables,
 * negative/non-finite thresholds, or non-integer thresholds strictly above `1`.
 */
export function resolveFuzzyMatch(atom: FactAtom): readonly BuiltinAssertion[] {
  if (atom.predicate !== "fuzzy_match" || atom.args.length !== 3) return [];
  const textATerm = atom.args[0];
  const textBTerm = atom.args[1];
  const thresholdTerm = atom.args[2];
  const rawA = asStringLiteral(textATerm);
  const rawB = asStringLiteral(textBTerm);
  const threshold = asFiniteNumber(thresholdTerm);
  if (
    textATerm === undefined ||
    textBTerm === undefined ||
    thresholdTerm === undefined ||
    rawA === undefined ||
    rawB === undefined ||
    threshold === undefined ||
    threshold < 0
  ) {
    return [];
  }

  if (rawA.length > MAX_FORMAT_LEN || rawB.length > MAX_FORMAT_LEN) {
    return [];
  }

  const tokensA = tokenizeNormalized(rawA);
  const tokensB = tokenizeNormalized(rawB);
  const normA = tokensA.join(" ");
  const normB = tokensB.join(" ");
  const maxLen = Math.max(normA.length, normB.length);

  let matched = false;
  let matchStrength = 0;

  if (threshold > 0 && threshold < 1) {
    const tokenSim = computeTokenSimilarity(rawA, rawB);
    const maxAllowedDist = Math.floor((1 - threshold) * maxLen + 1e-12);
    const dist = boundedLevenshteinDistance(normA, normB, maxAllowedDist);
    const editSim = dist === undefined ? 0 : maxLen === 0 ? 1 : 1 - dist / maxLen;
    const bestSim = tokenSim > editSim ? tokenSim : editSim;
    matched = bestSim >= threshold;
    matchStrength = roundStrength(bestSim);
  } else {
    if (!Number.isInteger(threshold)) return [];
    const dist = boundedLevenshteinDistance(normA, normB, threshold);
    if (dist !== undefined) {
      matched = true;
      matchStrength = roundStrength(maxLen === 0 ? 1 : 1 - dist / maxLen);
    }
  }

  const truth: TruthValue = matched ? "true" : "false";
  const groundedAtom: FactAtom = {
    predicate: "fuzzy_match",
    args: [textATerm, textBTerm, thresholdTerm]
  };
  const sourceId = `fuzzy:fuzzy_match:${threshold}:${rawA.length}:${rawB.length}:${fnv1aHex(`${rawA}\u0000${rawB}`)}`;
  return [
    {
      id: sourceId,
      atom: groundedAtom,
      truth,
      ...(matched ? { matchStrength } : {}),
      derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
    }
  ];
}

/** Dispatches regex-free deterministic fuzzy matching built-ins. */
export function resolveFuzzyBuiltin(atom: FactAtom): readonly BuiltinAssertion[] {
  if (atom.predicate === "fuzzy_match") return resolveFuzzyMatch(atom);
  return [];
}
