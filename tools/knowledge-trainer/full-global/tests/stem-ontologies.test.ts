import { describe, expect, it } from "vitest";
import {
  conceptLexiconEntrySchema,
  knowledgeFactSchema,
  type ConceptLexiconEntry,
  type KnowledgeFact
} from "../../../../packages/contracts/src/connections.ts";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  verifyKnowledgeBase
} from "../../../../packages/fluxiq/src/runtime/connections/index.ts";
import {
  BANNED_MULTI_WORD_DOMAIN_PHRASES,
  BANNED_SINGLE_DOMAIN_WORDS,
  isDomainNeutralFact,
  isDomainNeutralText,
  splitIdentifierWords
} from "../../dataset-assembly/index.ts";
import {
  assembleGlobalModelPack,
  buildGlobalModelLicense,
  PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION
} from "../../build-global-db-cli.ts";
import {
  buildCodingOntology,
  buildMathOntology,
  buildScienceOntology,
  buildUiWorkflowPack,
  buildUnitsAndMeasurements,
  buildWikidataPracticalPack,
  buildWikidataQuery,
  CODING_ONTOLOGY_LICENSE,
  CODING_ONTOLOGY_SOURCE,
  filterCyclicIsAFacts,
  MATH_ONTOLOGY_LICENSE,
  MATH_ONTOLOGY_SOURCE,
  NIST_CODATA_SOURCE,
  PUBCHEM_PERIODIC_SOURCE,
  PUBLIC_DOMAIN_LICENSE,
  SCIENCE_ONTOLOGY_LICENSE,
  SCIENCE_ONTOLOGY_SOURCE,
  WIKIDATA_PRACTICAL_STEM_FAMILIES,
  WIKIDATA_STEM_MIN_SITELINKS,
  WIKIDATA_STEM_TOTAL_LIMIT,
  WIKIDATA_STRUCTURED_DATA_LICENSE
} from "../index.ts";

const POLYSEMOUS_STEM_WORDS: ReadonlySet<string> = new Set([
  "order", "set", "map", "field", "key", "value", "run", "branch", "tag",
  "merge", "build", "test", "charge", "cell", "base", "power", "work",
  "state", "mode", "mean", "range", "scale", "root", "log", "filter",
  "sort", "patch"
]);

const BANNED_WEB_AND_PIXEL_WORDS: ReadonlySet<string> = new Set([
  ...BANNED_SINGLE_DOMAIN_WORDS.filter((word) => word !== "uri"),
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
  ...expectedArgs: readonly (string | number)[]
): KnowledgeFact | undefined {
  return facts.find((fact) => {
    if (fact.predicate !== predicate) return false;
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
      if (phrase.every((token, offset) => words[start + offset] === token)) {
        return true;
      }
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
      for (const anc of resolve(parent, stack)) {
        result.add(anc);
      }
    }
    stack.delete(node);
    ancestors.set(node, result);
    return result;
  };

  for (const node of nodes) {
    resolve(node, new Set());
  }
  return ancestors;
}

function assertLexiconGuardrails(entries: readonly ConceptLexiconEntry[]): void {
  for (const entry of entries) {
    expect(() => conceptLexiconEntrySchema.parse(entry)).not.toThrow();
    const forms = [...entry.surfaceForms, ...(entry.synonyms ?? [])];
    for (const form of forms) {
      expect(form.trim().length, `1-char bare form "${form}" on ${entry.id}`).toBeGreaterThanOrEqual(2);
      expect(hasWebOrPixelTerm(form), `web/pixel term in "${form}" on ${entry.id}`).toBe(false);
      if (POLYSEMOUS_STEM_WORDS.has(form.trim().toLowerCase())) {
        expect(
          entry.matchWeight ?? 1,
          `polysemous word "${form}" on ${entry.id} must cap matchWeight <= 0.78`
        ).toBeLessThanOrEqual(0.78);
      }
    }
    expect(hasWebOrPixelTerm(entry.concept), `web/pixel concept "${entry.concept}"`).toBe(false);
  }
}

describe("Wave 4 L1 STEM ontologies & governance", () => {
  it("builds math-ontology with number chains, K3 logic, constraints, statistics, and geometry", () => {
    const math = buildMathOntology();
    expect(math.facts.length).toBeGreaterThanOrEqual(180);
    expect(math.lexicon.length).toBeGreaterThanOrEqual(100);

    // Number systems subset_of chain
    expect(findFact(math.facts, "subset_of", "natural_number", "integer")).toBeDefined();
    expect(findFact(math.facts, "subset_of", "integer", "rational_number")).toBeDefined();
    expect(findFact(math.facts, "subset_of", "rational_number", "real_number")).toBeDefined();
    expect(findFact(math.facts, "subset_of", "real_number", "complex_number")).toBeDefined();

    // Arithmetic & constraint pairs
    expect(hasDisjointPair(math.facts, "even_number", "odd_number")).toBe(true);
    expect(hasDisjointPair(math.facts, "positive_number", "negative_number")).toBe(true);
    expect(findFact(math.facts, "opposite_of", "addition", "subtraction")).toBeDefined();
    expect(findFact(math.facts, "opposite_of", "multiplication", "division")).toBeDefined();
    expect(hasDisjointPair(math.facts, "constraint_satisfied", "constraint_violated")).toBe(true);

    // K3 logic mutually disjoint
    expect(hasDisjointPair(math.facts, "true_value", "false_value")).toBe(true);
    expect(hasDisjointPair(math.facts, "true_value", "unknown_value")).toBe(true);
    expect(hasDisjointPair(math.facts, "false_value", "unknown_value")).toBe(true);

    // Probability/stats & geometry/angles
    expect(hasDisjointPair(math.facts, "correlation", "causation")).toBe(true);
    expect(hasDisjointPair(math.facts, "vector", "scalar")).toBe(true);
    for (const [a, b] of [
      ["acute_angle", "right_angle"],
      ["acute_angle", "obtuse_angle"],
      ["acute_angle", "straight_angle"],
      ["right_angle", "obtuse_angle"],
      ["right_angle", "straight_angle"],
      ["obtuse_angle", "straight_angle"]
    ] as const) {
      expect(hasDisjointPair(math.facts, a, b)).toBe(true);
    }

    for (const fact of math.facts) {
      expect(fact.source).toBe(MATH_ONTOLOGY_SOURCE);
      expect(fact.license).toBe(MATH_ONTOLOGY_LICENSE);
      expect(isDomainNeutralFact(fact)).toBe(true);
    }
    assertLexiconGuardrails(math.lexicon);
  });

  it("builds coding-ontology with format_valid links, CI/CD chains, failure axioms, and zero web words", () => {
    const coding = buildCodingOntology();
    expect(coding.facts.length).toBeGreaterThanOrEqual(180);
    expect(coding.lexicon.length).toBeGreaterThanOrEqual(90);

    // All 7 validated_by_format_kind links
    for (const [concept, formatKind] of [
      ["uuid_value", "uuid"],
      ["semver_value", "semver"],
      ["iso_date_value", "iso_date"],
      ["mime_type_value", "mime"],
      ["uri_value", "uri"],
      ["email_value", "email"],
      ["json_format", "json"]
    ] as const) {
      expect(findFact(coding.facts, "validated_by_format_kind", concept, formatKind)).toBeDefined();
    }

    // Mutually disjoint primitive types
    const primitives = ["string_type", "integer_type", "float_type", "boolean_type", "null_type", "byte_sequence"];
    for (let i = 0; i < primitives.length; i += 1) {
      for (let j = i + 1; j < primitives.length; j += 1) {
        expect(hasDisjointPair(coding.facts, primitives[i]!, primitives[j]!)).toBe(true);
      }
    }

    // Prerequisite & inhibition/causal axioms
    expect(findFact(coding.facts, "requires", "deploy", "test_run")).toBeDefined();
    expect(findFact(coding.facts, "requires", "test_run", "compile")).toBeDefined();
    expect(findFact(coding.facts, "requires", "compile", "install_dependencies")).toBeDefined();
    expect(findFact(coding.facts, "prevents", "syntax_error", "compile")).toBeDefined();
    expect(findFact(coding.facts, "prevents", "type_error", "compile")).toBeDefined();
    expect(findFact(coding.facts, "prevents", "merge_conflict", "merge_op")).toBeDefined();
    expect(findFact(coding.facts, "causes", "expired_credential", "auth_error")).toBeDefined();

    // Idempotency exclusion & mereology
    expect(hasDisjointPair(coding.facts, "idempotent_operation", "non_idempotent_operation")).toBe(true);
    expect(findFact(coding.facts, "is_a", "fetch_artifact", "idempotent_operation")).toBeDefined();
    expect(findFact(coding.facts, "is_a", "deploy", "non_idempotent_operation")).toBeDefined();
    expect(findFact(coding.facts, "part_of", "commit_ref", "vcs_branch")).toBeDefined();
    expect(findFact(coding.facts, "part_of", "build_job", "ci_pipeline")).toBeDefined();

    for (const fact of coding.facts) {
      expect(fact.source).toBe(CODING_ONTOLOGY_SOURCE);
      expect(fact.license).toBe(CODING_ONTOLOGY_LICENSE);
      expect(hasWebOrPixelTerm(fact.id)).toBe(false);
      expect(hasWebOrPixelTerm(fact.predicate)).toBe(false);
      for (const arg of fact.args) {
        if (arg.kind === "literal" && typeof arg.value === "string") {
          expect(hasWebOrPixelTerm(arg.value)).toBe(false);
        }
      }
    }
    assertLexiconGuardrails(coding.lexicon);
  });

  it("builds science-ontology with 20 CODATA constants, 118 elements, GHS hazards, and biology chain", () => {
    const science = buildScienceOntology();
    expect(science.stats.constantCount).toBe(20);
    expect(science.stats.elementCount).toBe(118);

    const constantFacts = science.facts.filter((fact) => fact.predicate === "physical_constant");
    expect(constantFacts).toHaveLength(20);
    expect(findFact(science.facts, "physical_constant", "speed_of_light_vacuum", 299792458, "m_per_s")).toBeDefined();
    expect(findFact(science.facts, "physical_constant", "standard_gravity", 9.80665, "m_per_s2")).toBeDefined();
    expect(findFact(science.facts, "physical_constant", "water_boiling_celsius", 100, "celsius")).toBeDefined();
    for (const fact of constantFacts) {
      expect(fact.source).toBe(NIST_CODATA_SOURCE);
      expect(fact.license).toBe(PUBLIC_DOMAIN_LICENSE);
    }

    const atomicNumbers = science.facts.filter((fact) => fact.predicate === "atomic_number");
    expect(atomicNumbers).toHaveLength(118);
    const seenZ = new Set(atomicNumbers.map((fact) => (fact.args[1]?.kind === "literal" ? fact.args[1].value : undefined)));
    expect(seenZ.size).toBe(118);
    expect(findFact(science.facts, "element_symbol", "hydrogen", "H")).toBeDefined();
    expect(findFact(science.facts, "element_symbol", "iron", "Fe")).toBeDefined();
    expect(findFact(science.facts, "element_symbol", "oganesson", "Og")).toBeDefined();
    expect(findFact(science.facts, "standard_state", "mercury", "liquid")).toBeDefined();
    expect(findFact(science.facts, "standard_state", "helium", "gas")).toBeDefined();
    for (const fact of atomicNumbers) {
      expect(fact.source).toBe(PUBCHEM_PERIODIC_SOURCE);
      expect(fact.license).toBe(PUBLIC_DOMAIN_LICENSE);
    }

    // Disjoint states of matter, element classes, acid/neutral/base, scientific method
    expect(hasDisjointPair(science.facts, "solid", "liquid")).toBe(true);
    expect(hasDisjointPair(science.facts, "gas", "plasma")).toBe(true);
    expect(hasDisjointPair(science.facts, "metal", "nonmetal")).toBe(true);
    expect(hasDisjointPair(science.facts, "metalloid", "noble_gas")).toBe(true);
    expect(hasDisjointPair(science.facts, "acid", "neutral_solution")).toBe(true);
    expect(hasDisjointPair(science.facts, "acid", "base_alkali")).toBe(true);
    expect(hasDisjointPair(science.facts, "neutral_solution", "base_alkali")).toBe(true);
    expect(hasDisjointPair(science.facts, "control_group", "treatment_group")).toBe(true);
    expect(hasDisjointPair(science.facts, "correlation", "causation")).toBe(true);

    // Phase-change opposites, GHS hazards, biology chain, sensors/calibration
    expect(findFact(science.facts, "opposite_of", "melting", "freezing")).toBeDefined();
    expect(findFact(science.facts, "opposite_of", "evaporation", "condensation")).toBeDefined();
    expect(findFact(science.facts, "incompatible_with", "flammable", "oxidizer")).toBeDefined();
    expect(findFact(science.facts, "incompatible_with", "acid", "base_alkali")).toBeDefined();
    expect(findFact(science.facts, "part_of", "molecule", "organelle")).toBeDefined();
    expect(findFact(science.facts, "part_of", "organelle", "cell")).toBeDefined();
    expect(findFact(science.facts, "part_of", "cell", "tissue")).toBeDefined();
    expect(findFact(science.facts, "part_of", "tissue", "organ")).toBeDefined();
    expect(findFact(science.facts, "part_of", "organ", "organism")).toBeDefined();
    expect(findFact(science.facts, "part_of", "organism", "population")).toBeDefined();
    expect(findFact(science.facts, "part_of", "population", "ecosystem")).toBeDefined();
    expect(findFact(science.facts, "requires", "accurate_measurement", "calibration")).toBeDefined();

    for (const fact of science.facts) {
      expect([SCIENCE_ONTOLOGY_SOURCE, NIST_CODATA_SOURCE, PUBCHEM_PERIODIC_SOURCE]).toContain(fact.source);
      expect([SCIENCE_ONTOLOGY_LICENSE, PUBLIC_DOMAIN_LICENSE]).toContain(fact.license);
      expect(isDomainNeutralFact(fact)).toBe(true);
    }
    assertLexiconGuardrails(science.lexicon);
  });

  it("expands units-measurements to >=16 dimensions and separates temperature_delta from unit_conversion", () => {
    const units = buildUnitsAndMeasurements();
    expect(units.stats.dimensionCount).toBeGreaterThanOrEqual(16);

    // Linear temperature bug is fixed: no `unit_conversion` for celsius/fahrenheit/kelvin
    expect(findFact(units.facts, "unit_conversion", "celsius", "fahrenheit")).toBeUndefined();
    expect(findFact(units.facts, "unit_conversion", "celsius", "kelvin")).toBeUndefined();
    expect(findFact(units.facts, "unit_conversion", "fahrenheit", "celsius")).toBeUndefined();

    // Temperature scale deltas & affine Kelvin mappings are explicitly separated
    expect(findFact(units.facts, "temperature_delta_conversion", "celsius", "fahrenheit", 1.8)).toBeDefined();
    expect(findFact(units.facts, "temperature_delta_conversion", "celsius", "kelvin", 1)).toBeDefined();
    expect(findFact(units.facts, "temperature_scale_affine", "celsius", "kelvin", 1, 273.15)).toBeDefined();

    // New STEM dimensions present
    for (const dim of ["area", "speed", "force", "energy", "power", "pressure", "frequency", "angle", "data_rate"]) {
      expect(findFact(units.facts, "is_a", dim, "measurement_dimension")).toBeDefined();
    }
    expect(findFact(units.facts, "unit_conversion", "atm", "pascal", 101325)).toBeDefined();
    expect(findFact(units.facts, "unit_conversion", "kW", "watt", 1000)).toBeDefined();
    expect(findFact(units.facts, "unit_conversion", "m_per_s", "km_per_h", 3.6)).toBeDefined();
  });

  it("caps Wikidata STEM families at sitelinks >= 25, total <= 1,500, and CC0-1.0 only", () => {
    const totalStemLimit = WIKIDATA_PRACTICAL_STEM_FAMILIES.reduce((sum, family) => sum + family.limit, 0);
    expect(totalStemLimit).toBeLessThanOrEqual(WIKIDATA_STEM_TOTAL_LIMIT);
    for (const family of WIKIDATA_PRACTICAL_STEM_FAMILIES) {
      expect(family.minSitelinks).toBeGreaterThanOrEqual(WIKIDATA_STEM_MIN_SITELINKS);
      const query = buildWikidataQuery(family);
      expect(query).toContain(`FILTER(?sitelinks >= ${String(family.minSitelinks)})`);
    }

    const samplePack = buildWikidataPracticalPack([
      { qid: "Q28865", label: "Python", family: "programming_language" },
      { qid: "Q11379", label: "Energy", family: "physical_quantity" }
    ]);
    for (const fact of samplePack.facts) {
      expect(fact.license).toBe(WIKIDATA_STRUCTURED_DATA_LICENSE);
    }
    for (const entry of samplePack.lexicon) {
      expect(entry.license).toBe(WIKIDATA_STRUCTURED_DATA_LICENSE);
      expect(entry.matchWeight ?? 1).toBeLessThanOrEqual(0.78);
    }
  });

  it("passes Zod, verifyKnowledgeBase (0 errors), 0 is_a cycles, 0 disjoint contradictions, and strictly permissive licenses", () => {
    const math = buildMathOntology();
    const coding = buildCodingOntology();
    const science = buildScienceOntology();
    const units = buildUnitsAndMeasurements();
    const ui = buildUiWorkflowPack();

    const assembled = assembleGlobalModelPack([
      { name: "core-v0", facts: FLUXIQ_GLOBAL_MODEL_V0.facts, lexicon: FLUXIQ_GLOBAL_MODEL_V0.lexicon, rules: [] },
      { name: "ui-workflow", facts: ui.facts, lexicon: ui.lexicon, rules: ui.allGlobalRules },
      { name: "units", facts: units.facts, lexicon: units.lexicon, rules: [] },
      { name: "math-ontology", facts: math.facts, lexicon: math.lexicon, rules: [] },
      { name: "coding-ontology", facts: coding.facts, lexicon: coding.lexicon, rules: [] },
      { name: "science-ontology", facts: science.facts, lexicon: science.lexicon, rules: [] }
    ]);

    // Strict permissive license check (0 CC-BY-SA, 0 NC)
    const defaultLicense = buildGlobalModelLicense(false);
    expect(defaultLicense).toContain(PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION);
    expect(defaultLicense).not.toMatch(/by-sa|sharealike|noncommercial|\bnc\b/iu);
    for (const fact of [...math.facts, ...coding.facts, ...science.facts]) {
      expect(() => knowledgeFactSchema.parse(fact)).not.toThrow();
      expect(fact.license ?? "").not.toMatch(/by-sa|sharealike|noncommercial|\bnc\b/iu);
    }

    // Zero is_a cycles across all STEM + units packs
    const stemCycleCheck = filterCyclicIsAFacts([...math.facts, ...coding.facts, ...science.facts, ...units.facts]);
    expect(stemCycleCheck.stats.remainingCycles).toBe(0);
    expect(stemCycleCheck.stats.selfLoopsRemoved).toBe(0);
    expect(stemCycleCheck.stats.cycleEdgesRemoved).toBe(0);
    expect(assembled.isACycleStats.remainingCycles).toBe(0);

    // Zero is_a / disjoint_with contradictions
    const stemFacts = [...math.facts, ...coding.facts, ...science.facts];
    const ancestors = computeIsAAncestors(stemFacts);
    for (const fact of stemFacts) {
      if (fact.predicate !== "disjoint_with") continue;
      const left = fact.args[0]?.kind === "literal" ? String(fact.args[0].value) : "";
      const right = fact.args[1]?.kind === "literal" ? String(fact.args[1].value) : "";
      expect(ancestors.get(left)?.has(right) ?? false, `${left} is_a ${right} contradicts disjoint_with`).toBe(false);
      expect(ancestors.get(right)?.has(left) ?? false, `${right} is_a ${left} contradicts disjoint_with`).toBe(false);
      for (const [concept, ancSet] of ancestors) {
        expect(
          ancSet.has(left) && ancSet.has(right),
          `concept ${concept} is simultaneously subtype of disjoint ${left} and ${right}`
        ).toBe(false);
      }
    }

    // Static Knowledge Verifier passes with 0 errors and 0 rule cycles
    const verification = verifyKnowledgeBase([assembled.pack], SHARED_BENCHMARK_ENVIRONMENT, {
      rejectShadowedRules: true
    });
    const errors = verification.issues.filter((issue) => issue.severity === "error");
    expect(errors).toEqual([]);
    expect(verification.ok).toBe(true);

    // Ensure STEM lexicon concepts contain zero domain-banned terms
    for (const entry of [...math.lexicon, ...science.lexicon]) {
      expect(isDomainNeutralText(entry.concept)).toBe(true);
    }
  });
});
