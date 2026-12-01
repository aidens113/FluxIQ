import { describe, expect, it } from "vitest";
import type { ElementFingerprint, ElementFingerprintCandidate } from "../contracts.ts";
import { createElementMatcher, scoreElementFingerprintCandidate, scoreElementFingerprintCandidates } from "../index.ts";
import { createElementMatcher as createLegacyMatcher, scoreElementFingerprintCandidate as legacyScore, scoreElementFingerprintCandidates as legacyScoreAll } from "./legacy-matcher.ts";

// The matcher shares its comparisons with the environment node engine. This
// proves it still scores, ranks and reports exactly as the matcher it replaced
// (kept beside this test as `legacy-matcher.ts`), over random inputs drawn from
// a vocabulary that includes every character a structural path might contain.

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const WORDS = ["main", "ul", "li", "button", "Button", "row", "list", "a", "nth-child", "2", "3", "send", "Send report", "  spaced  out ", "x"];
const GLUE = [" ", "  ", "/", ".", ">", " > ", "[", "]", "(", ")", "=", ":", "::", "\t", "\n", "", "-", "_"];
const BLANKS = [undefined, "", "   ", 42, true, null, ["a"], { a: 1 }];

type Pick = <T>(items: readonly T[]) => T;

function textOf(pick: Pick, chance: () => number): unknown {
  if (chance() < 0.12) return pick(BLANKS);
  const count = 1 + Math.floor(chance() * 5);
  let out = "";
  for (let index = 0; index < count; index += 1) out += (index ? pick(GLUE) : "") + pick(WORDS);
  return out;
}

function boundsOf(pick: Pick, chance: () => number): unknown {
  const roll = chance();
  if (roll < 0.2) return undefined;
  if (roll < 0.28) return pick([null, "0,0,1,1", [1, 2, 3, 4], {}, { x: 1 }, { x: Number.NaN, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: -5, height: 10 }, { x: 0, y: 0, width: Infinity, height: 1 }]);
  const number = (): number => Math.round(chance() * 400) - 50;
  return { x: number(), y: number(), width: Math.abs(number()), height: Math.abs(number()) };
}

function statePathOf(pick: Pick, chance: () => number): unknown {
  const roll = chance();
  if (roll < 0.3) return undefined;
  if (roll < 0.6) return textOf(pick, chance);
  return { namespace: pick(WORDS), path: pick(WORDS) };
}

function sideOf(pick: Pick, chance: () => number, candidateId?: string): ElementFingerprint & { candidateId?: string; isVisibleOnViewport?: boolean } {
  const side: Record<string, unknown> = {};
  for (const name of ["visibleText", "accessibleName", "label", "id", "testId", "automationId", "entityId", "role", "entityKind", "queryPath"]) {
    if (chance() < 0.7) side[name] = textOf(pick, chance);
  }
  const statePath = statePathOf(pick, chance);
  if (statePath !== undefined) side.statePath = statePath;
  const bounds = boundsOf(pick, chance);
  if (bounds !== undefined) side.bounds = bounds;
  if (candidateId !== undefined) {
    side.candidateId = candidateId;
    if (chance() < 0.6) side.isVisibleOnViewport = chance() < 0.7;
  }
  return side as ElementFingerprint;
}

describe("the matcher scores as it did before it shared the engine's comparisons", () => {
  const chance = random(20261130);
  const pick: Pick = (items) => items[Math.floor(chance() * items.length)]!;
  const shared = createElementMatcher();
  const legacy = createLegacyMatcher();

  it("gives the same score, field for field, over random fingerprints and candidates", () => {
    for (let round = 0; round < 4_000; round += 1) {
      const saved = sideOf(pick, chance);
      const candidate = sideOf(pick, chance, `c${String(round)}`) as ElementFingerprintCandidate;
      const options = chance() < 0.3 ? { weights: { queryPath: Math.round(chance() * 50), bounds: Math.round(chance() * 30) }, metadata: { round } } : undefined;
      expect(scoreElementFingerprintCandidate(saved, candidate, options), JSON.stringify({ saved, candidate })).toEqual(legacyScore(saved, candidate, options));
      expect(shared.scoreCandidate(saved, candidate, options)).toEqual(legacy.scoreCandidate(saved, candidate, options));
    }
  });

  it("gives the same ranking and floor over random candidate lists", () => {
    for (let round = 0; round < 500; round += 1) {
      const saved = sideOf(pick, chance);
      const candidates = Array.from({ length: 1 + Math.floor(chance() * 6) }, (_, index) => sideOf(pick, chance, `c${String(index)}`) as ElementFingerprintCandidate);
      const options = chance() < 0.5 ? { minimumNormalizedScore: Math.round(chance() * 10) / 10 } : {};
      expect(scoreElementFingerprintCandidates(saved, candidates, options)).toEqual(legacyScoreAll(saved, candidates, options));
      expect(shared.bestCandidate(saved, candidates, options)).toEqual(legacy.bestCandidate(saved, candidates, options));
    }
  });

  it("scores selector-shaped query paths as before", () => {
    const saved = { queryPath: "main > ul > li:nth-child(2) > button" };
    const candidate = { candidateId: "c", queryPath: "main > ul > li:nth-child(3) > button" };
    const score = scoreElementFingerprintCandidate(saved, candidate);
    expect(score).toEqual(legacyScore(saved, candidate));
    expect(score.positiveContributions[0]?.score).toBeCloseTo(8.667, 3);
  });
});
