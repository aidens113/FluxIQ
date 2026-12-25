import { describe, expect, it } from "vitest";
import {
  conceptLexiconEntrySchema,
  DEPTH_BUCKETS,
  DISTANCE_BUCKETS,
  FAILURE_KINDS,
  knowledgeFactSchema,
  LIFECYCLE_STATES,
  METRIC_TRENDS,
  NODE_AGENCY_KINDS,
  RECOVERY_STRATEGIES,
  REFERENCE_FRAME_KINDS,
  RETRY_SAFETY_LEVELS,
  TERMINAL_LIFECYCLE_STATES,
  type ConceptLexiconEntry,
  type KnowledgeFact
} from "../../../../packages/contracts/src/connections.ts";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../../../packages/fluxiq/src/runtime/connections/global-model/index.ts";
import { verifyKnowledgeBase } from "../../../../packages/fluxiq/src/runtime/connections/index.ts";
import {
  BANNED_MULTI_WORD_DOMAIN_PHRASES,
  BANNED_SINGLE_DOMAIN_WORDS,
  isDomainNeutralFact,
  isDomainNeutralText,
  splitIdentifierWords
} from "../../dataset-assembly/index.ts";
import { assembleGlobalModelPack } from "../../build-global-db-cli.ts";
import {
  buildCodingOntology,
  buildErrorRecoveryLifecycleOntology,
  buildMathOntology,
  buildScienceOntology,
  buildSpatialTemporalVisualSchemaOntology,
  buildUiWorkflowPack,
  buildUnitsAndMeasurements,
  ERROR_RECOVERY_LIFECYCLE_LICENSE,
  ERROR_RECOVERY_LIFECYCLE_SOURCE,
  filterCyclicIsAFacts,
  parseOewnJson,
  SPATIAL_TEMPORAL_VISUAL_LICENSE,
  SPATIAL_TEMPORAL_VISUAL_SOURCE
} from "../index.ts";

const BANNED_WEB_AND_PIXEL_WORDS: ReadonlySet<string> = new Set([
  ...BANNED_SINGLE_DOMAIN_WORDS,
  "pixel",
  "pixels",
  "screenshot",
  "screenshots",
  "tab",
  "tabs"
]);

function findFact(
  facts: readonly KnowledgeFact[],
  predicate: string,
  ...expectedArgs: readonly (string | number | boolean)[]
): KnowledgeFact | undefined {
  return facts.find((fact) => {
    if (fact.predicate !== predicate) return false;
    if (fact.args.length !== expectedArgs.length) return false;
    for (let i = 0; i < expectedArgs.length; i += 1) {
      const arg = fact.args[i];
      if (arg?.kind !== "literal" || arg.value !== expectedArgs[i]) return false;
    }
    return true;
  });
}

function hasDisjointPair(facts: readonly KnowledgeFact[], left: string, right: string): boolean {
  return (
    findFact(facts, "disjoint_with", left, right) !== undefined ||
    findFact(facts, "disjoint_with", right, left) !== undefined
  );
}

function hasWebOrPixelTerm(text: string): boolean {
  const words = splitIdentifierWords(text);
  for (const word of words) {
    if (BANNED_WEB_AND_PIXEL_WORDS.has(word)) return true;
  }
  for (const phrase of BANNED_MULTI_WORD_DOMAIN_PHRASES) {
    for (let start = 0; start + phrase.length <= words.length; start += 1) {
      if (phrase.every((token, offset) => words[start + offset] === token)) return true;
    }
  }
  return false;
}

function computeIsAAncestors(facts: readonly KnowledgeFact[]): Map<string, Set<string>> {
  const parents = new Map<string, Set<string>>();
  const nodes = new Set<string>();
  for (const fact of facts) {
    if (fact.predicate !== "is_a") continue;
    const child = fact.args[0];
    const parent = fact.args[1];
    if (child?.kind !== "literal" || typeof child.value !== "string") continue;
    if (parent?.kind !== "literal" || typeof parent.value !== "string") continue;
    nodes.add(child.value);
    nodes.add(parent.value);
    const set = parents.get(child.value) ?? new Set<string>();
    set.add(parent.value);
    parents.set(child.value, set);
  }
  const ancestors = new Map<string, Set<string>>();
  const resolve = (node: string, stack: Set<string>): Set<string> => {
    const cached = ancestors.get(node);
    if (cached !== undefined) return cached;
    const result = new Set<string>([node]);
    stack.add(node);
    for (const parent of parents.get(node) ?? []) {
      if (stack.has(parent)) continue;
      for (const anc of resolve(parent, stack)) result.add(anc);
    }
    stack.delete(node);
    ancestors.set(node, result);
    return result;
  };
  for (const node of nodes) resolve(node, new Set());
  return ancestors;
}

function assertLexiconGuardrails(entries: readonly ConceptLexiconEntry[]): void {
  for (const entry of entries) {
    expect(() => conceptLexiconEntrySchema.parse(entry)).not.toThrow();
    expect(hasWebOrPixelTerm(entry.concept), `banned word in concept ${entry.concept}`).toBe(false);
    for (const form of [...entry.surfaceForms, ...(entry.synonyms ?? [])]) {
      expect(form.trim().length, `1-char bare form "${form}" on ${entry.id}`).toBeGreaterThanOrEqual(2);
      expect(hasWebOrPixelTerm(form), `banned word in form "${form}" on ${entry.id}`).toBe(false);
      if (!form.trim().includes(" ")) {
        expect(
          entry.matchWeight ?? 1,
          `single-word form "${form}" on ${entry.id} must cap matchWeight <= 0.78`
        ).toBeLessThanOrEqual(0.78);
      }
    }
  }
}

describe("Wave 5 rich L1 ontologies", () => {
  it("covers all 11 FailureKinds, RetrySafety, RecoveryStrategy, 11 LifecycleStates, transitions, and 10 compensating pairs", () => {
    const result = buildErrorRecoveryLifecycleOntology();

    for (const kind of FAILURE_KINDS) {
      expect(findFact(result.facts, "is_a", kind, "failure_kind")).toBeDefined();
      expect(result.lexicon.find((entry) => entry.concept === kind)).toBeDefined();
      expect(result.facts.some((fact) => fact.predicate === "retry_safety" && fact.args[0]?.kind === "literal" && fact.args[0].value === kind)).toBe(true);
      expect(result.facts.some((fact) => fact.predicate === "recovery_strategy" && fact.args[0]?.kind === "literal" && fact.args[0].value === kind)).toBe(true);
    }

    for (const level of RETRY_SAFETY_LEVELS) {
      expect(findFact(result.facts, "is_a", level, "retry_safety_level")).toBeDefined();
      expect(result.lexicon.find((entry) => entry.concept === level)).toBeDefined();
    }
    expect(hasDisjointPair(result.facts, "safe", "reconcile_first")).toBe(true);
    expect(hasDisjointPair(result.facts, "safe", "never")).toBe(true);
    expect(hasDisjointPair(result.facts, "reconcile_first", "never")).toBe(true);

    for (const strategy of RECOVERY_STRATEGIES) {
      expect(findFact(result.facts, "is_a", strategy, "recovery_strategy")).toBeDefined();
      expect(result.lexicon.find((entry) => entry.concept === strategy)).toBeDefined();
    }

    for (const state of LIFECYCLE_STATES) {
      const expectedTerminal = TERMINAL_LIFECYCLE_STATES.includes(state);
      expect(findFact(result.facts, "terminal_state", state, expectedTerminal)).toBeDefined();
      expect(result.lexicon.find((entry) => entry.concept === state)).toBeDefined();
    }

    // All 11 lifecycle states pairwise disjoint
    for (let i = 0; i < LIFECYCLE_STATES.length; i += 1) {
      for (let j = i + 1; j < LIFECYCLE_STATES.length; j += 1) {
        expect(hasDisjointPair(result.facts, LIFECYCLE_STATES[i]!, LIFECYCLE_STATES[j]!)).toBe(true);
      }
    }

    // Timeout and partial completion must reconcile first and forbid direct retry
    expect(findFact(result.facts, "retry_safety", "timeout", "reconcile_first")).toBeDefined();
    expect(findFact(result.facts, "retry_safety", "partial_completion", "reconcile_first")).toBeDefined();
    expect(findFact(result.facts, "prevents", "timeout", "retry_direct")).toBeDefined();
    expect(findFact(result.facts, "causes", "partial_completion", "inconsistent_state")).toBeDefined();
    expect(findFact(result.facts, "requires", "compensate_prior", "compensating_action")).toBeDefined();
    expect(findFact(result.facts, "precedes", "pending", "active")).toBeDefined();

    // All 10 bidirectional compensating_action pairs
    for (const [a, b] of [
      ["create", "delete"],
      ["open", "close"],
      ["lock", "unlock"],
      ["enable", "disable"],
      ["subscribe", "unsubscribe"],
      ["pause", "resume"],
      ["assign", "unassign"],
      ["archive", "restore"],
      ["approve", "reject"],
      ["connect", "disconnect"]
    ] as const) {
      expect(findFact(result.facts, "compensating_action", a, b)).toBeDefined();
      expect(findFact(result.facts, "compensating_action", b, a)).toBeDefined();
      expect(findFact(result.facts, "opposite_of", a, b)).toBeDefined();
    }

    expect(result.stats.lifecycleTransitions).toBeGreaterThanOrEqual(25);
    for (const fact of result.facts) {
      expect(() => knowledgeFactSchema.parse(fact)).not.toThrow();
      expect(fact.source).toBe(ERROR_RECOVERY_LIFECYCLE_SOURCE);
      expect(fact.license).toBe(ERROR_RECOVERY_LIFECYCLE_LICENSE);
      expect(isDomainNeutralFact(fact)).toBe(true);
      expect(hasWebOrPixelTerm(fact.id)).toBe(false);
    }
    assertLexiconGuardrails(result.lexicon);
  });

  it("covers spatial/2.5D/reference-frame axioms, Allen temporal relations, and neutral visual affordance schemas", () => {
    const result = buildSpatialTemporalVisualSchemaOntology();

    for (const rel of ["contains", "inside", "adjacent_to", "aligned_with", "occludes", "approaching", "receding", "converging_to", "stalled"]) {
      expect(result.lexicon.find((entry) => entry.concept === rel)).toBeDefined();
    }
    for (const bucket of DEPTH_BUCKETS) {
      expect(findFact(result.facts, "is_a", bucket, "depth_bucket")).toBeDefined();
    }
    for (const bucket of DISTANCE_BUCKETS) {
      expect(findFact(result.facts, "is_a", bucket, "distance_bucket")).toBeDefined();
    }
    for (const frameKind of REFERENCE_FRAME_KINDS) {
      expect(findFact(result.facts, "is_a", frameKind, "reference_frame_kind")).toBeDefined();
    }
    for (const agencyKind of NODE_AGENCY_KINDS) {
      expect(findFact(result.facts, "is_a", agencyKind, "node_agency_kind")).toBeDefined();
    }
    for (const trend of METRIC_TRENDS) {
      expect(findFact(result.facts, "is_a", trend, "metric_trend")).toBeDefined();
    }

    // All 13 Allen relations present and mutually disjoint
    expect(result.stats.allenRelationCount).toBe(13);
    expect(findFact(result.facts, "inverse_of", "allen_before", "allen_after")).toBeDefined();
    expect(findFact(result.facts, "inverse_of", "allen_during", "allen_contains")).toBeDefined();
    expect(hasDisjointPair(result.facts, "allen_before", "allen_during")).toBe(true);
    expect(hasDisjointPair(result.facts, "allen_meets", "allen_overlaps")).toBe(true);

    // Temporal/calendar concepts
    for (const term of ["interval", "duration", "deadline", "expiry", "recurrence", "business_day", "calendar_day", "timezone"]) {
      expect(result.lexicon.find((entry) => entry.concept === term)).toBeDefined();
    }
    expect(hasDisjointPair(result.facts, "business_day", "weekend_day")).toBe(true);
    expect(hasDisjointPair(result.facts, "overdue", "on_time")).toBe(true);

    // Neutral structural-visual affordance schemas
    for (const schemaConcept of [
      "bounded_region",
      "aligned_grid",
      "foreground_overlay",
      "high_contrast_cta",
      "muted_disabled",
      "progress_indicator",
      "icon_control",
      "focus_ring",
      "text_bearing_region",
      "status_badge",
      "interactive_affordance",
      "passive_decoration"
    ]) {
      expect(result.lexicon.find((entry) => entry.concept === schemaConcept)).toBeDefined();
    }
    expect(hasDisjointPair(result.facts, "interactive_affordance", "passive_decoration")).toBe(true);
    expect(hasDisjointPair(result.facts, "high_contrast_cta", "muted_disabled")).toBe(true);
    expect(hasDisjointPair(result.facts, "foreground_overlay", "background_layer")).toBe(true);
    expect(findFact(result.facts, "prevents", "muted_disabled", "action_execution")).toBeDefined();
    expect(findFact(result.facts, "causes", "foreground_overlay", "occludes")).toBeDefined();

    for (const fact of result.facts) {
      expect(() => knowledgeFactSchema.parse(fact)).not.toThrow();
      expect(fact.source).toBe(SPATIAL_TEMPORAL_VISUAL_SOURCE);
      expect(fact.license).toBe(SPATIAL_TEMPORAL_VISUAL_LICENSE);
      expect(isDomainNeutralFact(fact)).toBe(true);
      expect(hasWebOrPixelTerm(fact.id)).toBe(false);
    }
    assertLexiconGuardrails(result.lexicon);
  });

  it("integrates cleanly with STEM, units, UI, and core-v1 with 0 cycles, 0 disjoint contradictions, and Static Verifier ok", () => {
    const math = buildMathOntology();
    const coding = buildCodingOntology();
    const science = buildScienceOntology();
    const units = buildUnitsAndMeasurements();
    const ui = buildUiWorkflowPack();
    const erlc = buildErrorRecoveryLifecycleOntology();
    const stv = buildSpatialTemporalVisualSchemaOntology();

    const assembled = assembleGlobalModelPack([
      { name: "core-v1", facts: FLUXIQ_GLOBAL_MODEL_V1.facts, lexicon: FLUXIQ_GLOBAL_MODEL_V1.lexicon, rules: FLUXIQ_GLOBAL_MODEL_V1.rules },
      { name: "ui-workflow", facts: ui.facts, lexicon: ui.lexicon, rules: ui.allGlobalRules },
      { name: "units", facts: units.facts, lexicon: units.lexicon, rules: [] },
      { name: "math-ontology", facts: math.facts, lexicon: math.lexicon, rules: [] },
      { name: "coding-ontology", facts: coding.facts, lexicon: coding.lexicon, rules: [] },
      { name: "science-ontology", facts: science.facts, lexicon: science.lexicon, rules: [] },
      { name: "error-recovery-lifecycle", facts: erlc.facts, lexicon: erlc.lexicon, rules: [] },
      { name: "spatial-temporal-visual", facts: stv.facts, lexicon: stv.lexicon, rules: [] }
    ]);

    const cycleCheck = filterCyclicIsAFacts(assembled.pack.facts);
    expect(cycleCheck.stats.remainingCycles).toBe(0);
    expect(cycleCheck.stats.selfLoopsRemoved).toBe(0);
    expect(assembled.isACycleStats.remainingCycles).toBe(0);

    const ancestors = computeIsAAncestors(assembled.pack.facts);
    for (const fact of assembled.pack.facts) {
      if (fact.predicate !== "disjoint_with") continue;
      const left = fact.args[0]?.kind === "literal" ? String(fact.args[0].value) : "";
      const right = fact.args[1]?.kind === "literal" ? String(fact.args[1].value) : "";
      expect(ancestors.get(left)?.has(right) ?? false, `${left} is_a ${right} contradicts disjoint_with`).toBe(false);
      expect(ancestors.get(right)?.has(left) ?? false, `${right} is_a ${left} contradicts disjoint_with`).toBe(false);
      for (const [concept, ancSet] of ancestors) {
        expect(
          ancSet.has(left) && ancSet.has(right),
          `concept ${concept} violates disjoint_with(${left}, ${right})`
        ).toBe(false);
      }
    }

    const verification = verifyKnowledgeBase([assembled.pack], SHARED_BENCHMARK_ENVIRONMENT, {
      rejectShadowedRules: true
    });
    const errors = verification.issues.filter((issue) => issue.severity === "error");
    expect(errors).toEqual([]);
    expect(verification.ok).toBe(true);

    for (const entry of [...erlc.lexicon, ...stv.lexicon]) {
      expect(isDomainNeutralText(entry.concept)).toBe(true);
    }
  });

  it("keys polysemous OEWN homographs by synset ID so unrelated senses never trigger is_a/disjoint_with collisions or cycles", () => {
    const oewn = parseOewnJson(
      {
        synsetFiles: {
          "noun.substance.json": {
            "14505095-n": { members: ["plasma"], partOfSpeech: "n" },
            "15016732-n": { members: ["plasma"], partOfSpeech: "n", hypernym: ["14964000-n"] },
            "14964000-n": { members: ["chalcedony"], partOfSpeech: "n", hypernym: ["14504356-n"] },
            "14504356-n": { members: ["solid"], partOfSpeech: "n" },
            "13882990-n": { members: ["solid"], partOfSpeech: "n" },
            "14504664-n": { members: ["gas"], partOfSpeech: "n" }
          },
          "verb.competition.json": {
            "01127799-v": { members: ["gas"], partOfSpeech: "v", hypernym: ["01127800-v"] },
            "01127800-v": { members: ["attack_verb"], partOfSpeech: "v", hypernym: ["13882990-n"] }
          },
          "noun.relation.json": {
            "05573181-n": { members: ["left"], partOfSpeech: "n" },
            "05572970-n": { members: ["right"], partOfSpeech: "n" },
            "00351994-n": { members: ["left"], partOfSpeech: "n", hypernym: ["04857572-n"] },
            "04857572-n": { members: ["right"], partOfSpeech: "n" }
          }
        },
        entryFiles: {
          "entries-l.json": {
            left: {
              n: {
                sense: [{ id: "left%1:09:00::", synset: "05573181-n", antonym: ["right%1:09:00::"] }]
              }
            }
          },
          "entries-r.json": {
            right: {
              n: {
                sense: [{ id: "right%1:09:00::", synset: "05572970-n", antonym: ["left%1:09:00::"] }]
              }
            }
          }
        }
      },
      { validateSchemas: true }
    );

    // Valid taxonomy edges are retained with disambiguated homograph concepts; monosemous concepts stay bare.
    expect(findFact(oewn.facts, "is_a", "plasma__15016732_n", "chalcedony")).toBeDefined();
    expect(findFact(oewn.facts, "is_a", "chalcedony", "solid__14504356_n")).toBeDefined();
    expect(findFact(oewn.facts, "is_a", "gas__01127799_v", "attack_verb")).toBeDefined();
    expect(findFact(oewn.facts, "is_a", "left__00351994_n", "right__04857572_n")).toBeDefined();

    // Disambiguated lexicon entries still ground the bare English surface forms.
    const plasmaMineralLex = oewn.lexicon.find((entry) => entry.concept === "plasma__15016732_n");
    expect(plasmaMineralLex?.surfaceForms).toEqual(["plasma"]);
    expect(oewn.lexicon.find((entry) => entry.concept === "chalcedony")?.surfaceForms).toEqual(["chalcedony"]);

    // Antonym edges bind to the exact sense synset concepts rather than collapsing all senses.
    expect(findFact(oewn.facts, "negates", "left__05573181_n", "right__05572970_n")).toBeDefined();
    expect(findFact(oewn.facts, "negates", "left", "right")).toBeUndefined();

    // Merging with science and spatial-temporal-visual ontologies produces 0 cycles and 0 disjoint contradictions.
    const science = buildScienceOntology();
    const stv = buildSpatialTemporalVisualSchemaOntology();
    const assembled = assembleGlobalModelPack([
      { name: "science-ontology", facts: science.facts, lexicon: science.lexicon, rules: [] },
      { name: "spatial-temporal-visual", facts: stv.facts, lexicon: stv.lexicon, rules: [] },
      { name: "open-english-wordnet-2026", facts: oewn.facts, lexicon: oewn.lexicon, rules: [] }
    ]);

    expect(assembled.isACycleStats.sccCountBefore).toBe(0);
    expect(assembled.isACycleStats.cycleEdgesRemoved).toBe(0);
    expect(assembled.isACycleStats.remainingCycles).toBe(0);

    const ancestors = computeIsAAncestors(assembled.pack.facts);
    for (const fact of assembled.pack.facts) {
      if (fact.predicate !== "disjoint_with") continue;
      const left = fact.args[0]?.kind === "literal" ? String(fact.args[0].value) : "";
      const right = fact.args[1]?.kind === "literal" ? String(fact.args[1].value) : "";
      expect(ancestors.get(left)?.has(right) ?? false).toBe(false);
      expect(ancestors.get(right)?.has(left) ?? false).toBe(false);
      for (const [concept, ancSet] of ancestors) {
        expect(ancSet.has(left) && ancSet.has(right), `${concept} violates disjoint_with(${left}, ${right})`).toBe(false);
      }
    }
  });
});
