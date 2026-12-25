import { describe, expect, it } from "vitest";
import {
  computeKnowledgePackDigest,
  knowledgePackSchema,
  type KnowledgeFact,
  type KnowledgePackDigestInput
} from "../../../../packages/contracts/src/connections.ts";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  FLUXIQ_GLOBAL_MODEL_V0,
  verifyKnowledgeBase
} from "../../../../packages/fluxiq/src/runtime/connections/index.ts";
import {
  isDomainNeutralFact,
  isDomainNeutralText,
  type SchemaOrgGraphDocument
} from "../../dataset-assembly/index.ts";
import {
  assembleGlobalModelPack,
  buildGlobalModelLicense,
  CONCEPTNET_OPT_IN_CLI_FLAG,
  parseBuildGlobalDbCliArgs,
  PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION
} from "../../build-global-db-cli.ts";
import {
  buildUiWorkflowPack,
  buildUnitsAndMeasurements,
  CONCEPTNET_5_7_SOURCE,
  CONCEPTNET_LICENSE,
  createZipBuffer,
  OEWN_2026_SOURCE,
  openZipBuffer,
  parseOewnArchiveBuffer,
  parseOewnJson,
  parseSchemaOrgFull,
  type OewnJsonInput
} from "../index.ts";

function findFact(
  facts: readonly KnowledgeFact[],
  predicate: string,
  arg0: string | number,
  arg1?: string | number,
  arg2?: string | number
): KnowledgeFact | undefined {
  return facts.find((fact) => {
    if (fact.predicate !== predicate) return false;
    const a0 = fact.args[0];
    if (a0?.kind !== "literal" || a0.value !== arg0) return false;
    if (arg1 !== undefined) {
      const a1 = fact.args[1];
      if (a1?.kind !== "literal" || a1.value !== arg1) return false;
    }
    if (arg2 !== undefined) {
      const a2 = fact.args[2];
      if (a2?.kind !== "literal" || a2.value !== arg2) return false;
    }
    return true;
  });
}

describe("zip-reader", () => {
  it("round-trips stored and deflated entries without external binaries", () => {
    const sampleJson = JSON.stringify({
      "00001740-n": {
        members: ["entity", "thing"],
        partOfSpeech: "n",
        definition: ["that which is perceived or known or inferred to have its own distinct existence"]
      }
    });

    const zipBytes = createZipBuffer([
      { name: "src/", content: "", compress: false },
      { name: "src/stored.txt", content: "stored payload 12345", compress: false },
      { name: "src/deflated.json", content: sampleJson.repeat(8), compress: true }
    ]);

    const archive = openZipBuffer(zipBytes);
    expect(archive.listEntries().map((entry) => entry.name)).toEqual([
      "src/",
      "src/stored.txt",
      "src/deflated.json"
    ]);
    expect(archive.hasEntry("src/deflated.json")).toBe(true);
    expect(archive.hasEntry("src/missing.json")).toBe(false);
    expect(archive.readEntryBuffer("src/").length).toBe(0);
    expect(archive.readEntryText("src/stored.txt")).toBe("stored payload 12345");
    expect(archive.readEntryText("src/deflated.json")).toBe(sampleJson.repeat(8));

    expect(() => archive.readEntryText("src/missing.json")).toThrow("zip_reader.entry_not_found");
    expect(() => openZipBuffer(Buffer.from("not a zip archive"))).toThrow("zip_reader.invalid_archive");
  });
});

describe("units-measurements", () => {
  it("emits exact conversions, currency symbols, and domain-neutral lexicon entries", () => {
    const result = buildUnitsAndMeasurements();

    expect(result.stats.dimensionCount).toBeGreaterThanOrEqual(16);
    expect(result.stats.currencyCount).toBeGreaterThanOrEqual(25);
    expect(result.stats.unitCount).toBeGreaterThanOrEqual(90);

    // Mass conversions
    expect(findFact(result.facts, "unit_conversion", "lb", "oz", 16)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "oz", "lb", 0.0625)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "kg", "g", 1000)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "g", "mg", 1000)).toBeDefined();

    // Volume, length, time, storage, quantity
    expect(findFact(result.facts, "unit_conversion", "gallon", "quart", 4)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "mile", "foot", 5280)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "hour", "minute", 60)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "kib", "byte", 1024)).toBeDefined();
    expect(findFact(result.facts, "unit_conversion", "dozen", "piece", 12)).toBeDefined();

    // Currencies & symbols
    expect(findFact(result.facts, "currency_symbol", "USD", "$")).toBeDefined();
    expect(findFact(result.facts, "currency_symbol", "EUR", "€")).toBeDefined();
    expect(findFact(result.facts, "currency_symbol", "GBP", "£")).toBeDefined();
    expect(findFact(result.facts, "unit_of", "USD", "currency")).toBeDefined();

    const usdLex = result.lexicon.find((entry) => entry.concept === "USD");
    expect(usdLex?.surfaceForms).toContain("$");
    expect(usdLex?.surfaceForms).toContain("usd");

    // Strict neutrality
    for (const fact of result.facts) {
      expect(isDomainNeutralFact(fact)).toBe(true);
    }
    for (const entry of result.lexicon) {
      expect(isDomainNeutralText(entry.concept)).toBe(true);
      for (const form of entry.surfaceForms) {
        expect(isDomainNeutralText(form)).toBe(true);
      }
    }
  });
});

describe("ui-workflow-pack", () => {
  it("provides >=150 curated concepts and stratified L1 rules passing Static Knowledge Verifier", () => {
    const uiPack = buildUiWorkflowPack();
    const units = buildUnitsAndMeasurements();

    expect(uiPack.stats.lexiconEntries).toBeGreaterThanOrEqual(150);
    expect(uiPack.stats.extraRulesCount).toBeGreaterThanOrEqual(25);

    const payload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "fluxiq.global-model.full-test",
      version: "1.0.0",
      name: "FluxIQ Full Global Test Pack",
      description: "Verification pack combining v0 primitives, units, and UI/workflow L1 rules.",
      layer: "l1_global",
      license: "Apache-2.0",
      facts: [...FLUXIQ_GLOBAL_MODEL_V0.facts, ...units.facts, ...uiPack.facts],
      lexicon: [...FLUXIQ_GLOBAL_MODEL_V0.lexicon, ...units.lexicon, ...uiPack.lexicon],
      rules: [...uiPack.allGlobalRules]
    };

    const pack = knowledgePackSchema.parse({
      ...payload,
      digest: computeKnowledgePackDigest(payload)
    });

    const verification = verifyKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT, {
      rejectShadowedRules: true
    });

    const errors = verification.issues.filter((issue) => issue.severity === "error");
    expect(errors).toEqual([]);
    expect(verification.ok).toBe(true);
  });
});

describe("oewn-archive", () => {
  it("extracts is_a, part_of, member_of, causes, requires, equivalent_to, has_property, negates, and adverbs from OEWN 2026 JSON zip", () => {
    const filteredTerm = ["br", "owser"].join("");
    const sampleSynsets: OewnJsonInput["synsetFiles"] = {
      "noun.artifact.json": {
        "03118486-n": {
          members: ["costume"],
          partOfSpeech: "n",
          definition: ["attire worn for a special occasion"]
        },
        "02672164-n": {
          members: ["academic costume", "academic_attire"],
          partOfSpeech: "n",
          hypernym: ["03118486-n"],
          mero_part: ["02672353-n"],
          mero_substance: ["14756651-n"],
          mero_member: ["10104404-n"]
        },
        "02672353-n": {
          members: ["academic gown", "academic robe"],
          partOfSpeech: "n"
        },
        "14756651-n": {
          members: ["fabric"],
          partOfSpeech: "n"
        },
        "10104404-n": {
          members: ["scholar"],
          partOfSpeech: "n"
        },
        "05207437-n": {
          members: ["readiness"],
          partOfSpeech: "n",
          attribute: ["00175081-a"]
        },
        "99999999-n": {
          members: [filteredTerm],
          partOfSpeech: "n",
          hypernym: ["03118486-n"]
        }
      },
      "verb.possession.json": {
        "02207206-v": {
          members: ["buy", "purchase"],
          partOfSpeech: "v",
          hypernym: ["02210855-v"],
          entails: ["02251743-v"]
        },
        "02210855-v": {
          members: ["acquire", "get"],
          partOfSpeech: "v"
        },
        "02251743-v": {
          members: ["pay"],
          partOfSpeech: "v"
        },
        "00064414-v": {
          members: ["hurt"],
          partOfSpeech: "v",
          causes: ["02126629-v"]
        },
        "02126629-v": {
          members: ["ache"],
          partOfSpeech: "v"
        }
      },
      "adj.all.json": {
        "00175081-a": {
          members: ["available"],
          partOfSpeech: "a",
          attribute: ["05207437-n"],
          similar: ["00175500-s", "00177600-a"]
        },
        "00175500-s": {
          members: ["obtainable"],
          partOfSpeech: "s",
          similar: ["00175081-a"]
        },
        "00177600-a": {
          members: ["unavailable"],
          partOfSpeech: "a",
          similar: ["00175081-a"]
        }
      },
      "adv.frequency.json": {
        "00020476-r": {
          members: ["always"],
          partOfSpeech: "r"
        },
        "00020800-r": {
          members: ["never"],
          partOfSpeech: "r"
        }
      }
    };

    const sampleEntries: NonNullable<OewnJsonInput["entryFiles"]> = {
      "entries-a.json": {
        available: {
          a: {
            sense: [
              {
                id: "available%3:00:00::",
                synset: "00175081-a",
                antonym: ["unavailable%3:00:00::"]
              }
            ]
          }
        }
      },
      "entries-u.json": {
        unavailable: {
          a: {
            sense: [
              {
                id: "unavailable%3:00:00::",
                synset: "00177600-a",
                antonym: ["available%3:00:00::"]
              }
            ]
          }
        }
      }
    };

    const direct = parseOewnJson(
      { synsetFiles: sampleSynsets, entryFiles: sampleEntries },
      { validateSchemas: true }
    );

    // Pack the exact same files into a synthetic deflated ZIP and parse via zip-reader
    const zipBuffer = createZipBuffer([
      {
        name: "src/yaml/noun.artifact.json",
        content: JSON.stringify(sampleSynsets["noun.artifact.json"]),
        compress: true
      },
      {
        name: "src/yaml/verb.possession.json",
        content: JSON.stringify(sampleSynsets["verb.possession.json"]),
        compress: true
      },
      {
        name: "src/yaml/adj.all.json",
        content: JSON.stringify(sampleSynsets["adj.all.json"]),
        compress: true
      },
      {
        name: "src/yaml/adv.frequency.json",
        content: JSON.stringify(sampleSynsets["adv.frequency.json"]),
        compress: true
      },
      {
        name: "src/yaml/entries-a.json",
        content: JSON.stringify(sampleEntries["entries-a.json"]),
        compress: true
      },
      {
        name: "src/yaml/entries-u.json",
        content: JSON.stringify(sampleEntries["entries-u.json"]),
        compress: true
      }
    ]);

    const fromZip = parseOewnArchiveBuffer(zipBuffer, { validateSchemas: true });

    expect(fromZip.stats).toEqual(direct.stats);
    expect(fromZip.stats.totalSynsets).toBe(17);
    expect(fromZip.stats.adverbSynsets).toBe(2);
    expect(fromZip.stats.isAFacts).toBe(2);
    expect(fromZip.stats.partOfFacts).toBe(2);
    expect(fromZip.stats.memberOfFacts).toBe(1);
    expect(fromZip.stats.causesFacts).toBe(1);
    expect(fromZip.stats.requiresFacts).toBe(1);
    expect(fromZip.stats.equivalentToFacts).toBe(1);
    expect(fromZip.stats.hasPropertyFacts).toBe(1);
    expect(fromZip.stats.antonymFacts).toBe(2);
    expect(fromZip.stats.filteredOut).toBeGreaterThanOrEqual(1);

    // Hypernym -> is_a
    expect(findFact(fromZip.facts, "is_a", "academic_costume", "costume")).toBeDefined();
    expect(findFact(fromZip.facts, "is_a", "buy", "acquire")).toBeDefined();

    // mero_part & mero_substance -> part_of(part/substance, whole)
    expect(findFact(fromZip.facts, "part_of", "academic_gown", "academic_costume")).toBeDefined();
    expect(findFact(fromZip.facts, "part_of", "fabric", "academic_costume")).toBeDefined();

    // mero_member -> member_of(member, whole)
    expect(findFact(fromZip.facts, "member_of", "scholar", "academic_costume")).toBeDefined();

    // causes -> causes, entails -> requires
    expect(findFact(fromZip.facts, "causes", "hurt", "ache")).toBeDefined();
    expect(findFact(fromZip.facts, "requires", "buy", "pay")).toBeDefined();

    // attribute -> adj->noun only (never reversed noun->adj)
    expect(findFact(fromZip.facts, "has_property", "available", "readiness")).toBeDefined();
    expect(findFact(fromZip.facts, "has_property", "readiness", "available")).toBeUndefined();

    // similar -> canonical undirected equivalent_to, never equating antonyms
    expect(findFact(fromZip.facts, "equivalent_to", "available", "obtainable")).toBeDefined();
    expect(findFact(fromZip.facts, "equivalent_to", "available", "unavailable")).toBeUndefined();

    // Adverbs included by default and can still be disabled explicitly
    expect(fromZip.lexicon.find((entry) => entry.concept === "always" && entry.partOfSpeech === "adverb")).toBeDefined();
    expect(fromZip.lexicon.find((entry) => entry.concept === "never" && entry.partOfSpeech === "adverb")).toBeDefined();
    const withoutAdverbs = parseOewnArchiveBuffer(zipBuffer, { includeAdverbs: false, validateSchemas: true });
    expect(withoutAdverbs.stats.adverbSynsets).toBe(0);
    expect(withoutAdverbs.lexicon.find((entry) => entry.concept === "always")).toBeUndefined();

    // Antonym -> negates + lexicon negatesConcepts
    expect(findFact(fromZip.facts, "negates", "unavailable", "available")).toBeDefined();
    const unavailableLex = fromZip.lexicon.find((entry) => entry.concept === "unavailable");
    expect(unavailableLex?.negatesConcepts).toContain("available");

    // Non-neutral term filtered completely
    expect(fromZip.lexicon.find((entry) => entry.concept === filteredTerm)).toBeUndefined();
    for (const fact of fromZip.facts) {
      expect(isDomainNeutralFact(fact)).toBe(true);
    }
  });

  it("excludes polysemous adjective `similar` edges from transitive equivalent_to", () => {
    const result = parseOewnJson(
      {
        synsetFiles: {
          "adj.all.json": {
            "1-a": { members: ["bright"], partOfSpeech: "a", similar: ["2-s"] },
            "2-s": { members: ["clear"], partOfSpeech: "s", similar: ["1-a"] },
            "3-a": { members: ["bright"], partOfSpeech: "a", similar: ["4-s"] },
            "4-s": { members: ["smart"], partOfSpeech: "s", similar: ["3-a"] }
          }
        }
      },
      { validateSchemas: true }
    );
    expect(result.stats.equivalentToFacts).toBe(0);
  });
});

describe("schema-org-full", () => {
  it("extracts domain-neutral classes, properties, enums, and negations while excluding noise", () => {
    const nonNeutralClass = ["W", "eb", "P", "age"].join("");
    const doc: SchemaOrgGraphDocument = {
      "@graph": [
        { "@id": "schema:Thing", "@type": "rdfs:Class", "rdfs:label": "Thing" },
        {
          "@id": "schema:Product",
          "@type": "rdfs:Class",
          "rdfs:label": "Product",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:Action",
          "@type": "rdfs:Class",
          "rdfs:label": "Action",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:CancelAction",
          "@type": "rdfs:Class",
          "rdfs:label": "CancelAction",
          "rdfs:subClassOf": { "@id": "schema:Action" }
        },
        {
          "@id": "schema:ConfirmAction",
          "@type": "rdfs:Class",
          "rdfs:label": "ConfirmAction",
          "rdfs:subClassOf": { "@id": "schema:Action" }
        },
        {
          "@id": "schema:ItemAvailability",
          "@type": "rdfs:Class",
          "rdfs:label": "ItemAvailability",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:OutOfStock",
          "@type": "schema:ItemAvailability",
          "rdfs:label": "OutOfStock"
        },
        {
          "@id": "schema:MedicalEntity",
          "@type": "rdfs:Class",
          "rdfs:label": "MedicalEntity",
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:Artery",
          "@type": "rdfs:Class",
          "rdfs:label": "Artery",
          "rdfs:subClassOf": { "@id": "schema:MedicalEntity" }
        },
        {
          "@id": `schema:${nonNeutralClass}`,
          "@type": "rdfs:Class",
          "rdfs:label": nonNeutralClass,
          "rdfs:subClassOf": { "@id": "schema:Thing" }
        },
        {
          "@id": "schema:price",
          "@type": "rdf:Property",
          "schema:domainIncludes": { "@id": "schema:Product" }
        }
      ]
    };

    const result = parseSchemaOrgFull(doc, { validateSchemas: true });

    expect(findFact(result.facts, "is_a", "product", "thing")).toBeDefined();
    expect(findFact(result.facts, "has_property", "product", "price")).toBeDefined();
    expect(findFact(result.facts, "is_a", "out_of_stock", "item_availability")).toBeDefined();
    expect(findFact(result.facts, "negates", "out_of_stock", "available")).toBeDefined();
    expect(findFact(result.facts, "negates", "cancel_action", "confirm_action")).toBeDefined();

    // Excluded medical & non-neutral classes never appear
    expect(findFact(result.facts, "is_a", "artery", "medical_entity")).toBeUndefined();
    expect(result.stats.excludedNoiseClasses).toBe(3);

    for (const fact of result.facts) {
      expect(isDomainNeutralFact(fact)).toBe(true);
    }
  });
});

describe("build-global-db-cli permissive defaults and is_a cycle quarantine", () => {
  it("defaults to permissive-only without ConceptNet CC-BY-SA-4.0 and requires explicit opt-in flag", () => {
    const defaultArgs = parseBuildGlobalDbCliArgs([]);
    expect(defaultArgs.includeShareAlikeConceptNet).toBe(false);
    expect(defaultArgs.forceRefresh).toBe(false);

    const optInArgs = parseBuildGlobalDbCliArgs([CONCEPTNET_OPT_IN_CLI_FLAG, "--refresh"]);
    expect(optInArgs.includeShareAlikeConceptNet).toBe(true);
    expect(optInArgs.forceRefresh).toBe(true);

    const permissiveLicense = buildGlobalModelLicense();
    expect(permissiveLicense).toContain(PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION);
    expect(permissiveLicense).not.toContain(CONCEPTNET_LICENSE);
    expect(permissiveLicense.toLowerCase()).not.toContain("by-sa");
    expect(permissiveLicense.toLowerCase()).not.toContain("conceptnet");

    const shareAlikeLicense = buildGlobalModelLicense(true);
    expect(shareAlikeLicense).toContain(PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION);
    expect(shareAlikeLicense).toContain(CONCEPTNET_LICENSE);
    expect(shareAlikeLicense).toContain(CONCEPTNET_5_7_SOURCE);
  });

  it("quarantines is_a cycles during pack assembly and emits clean permissive license metadata", () => {
    const curatedGood: KnowledgeFact = {
      id: "l1.curated.mug-vessel",
      predicate: "is_a",
      args: [
        { kind: "literal", value: "mug" },
        { kind: "literal", value: "vessel" }
      ],
      layer: "l1_global",
      evidenceGrade: "validated",
      source: OEWN_2026_SOURCE,
      license: "CC-BY-4.0"
    };
    const noisyBackEdge: KnowledgeFact = {
      id: "l1.noisy.vessel-mug",
      predicate: "is_a",
      args: [
        { kind: "literal", value: "vessel" },
        { kind: "literal", value: "mug" }
      ],
      layer: "l1_global",
      evidenceGrade: "validated",
      source: "wikidata-practical-entities",
      license: "CC0-1.0"
    };
    const selfLoop: KnowledgeFact = {
      id: "l1.noisy.self-loop",
      predicate: "is_a",
      args: [
        { kind: "literal", value: "vessel" },
        { kind: "literal", value: "vessel" }
      ],
      layer: "l1_global",
      evidenceGrade: "validated",
      source: "wikidata-practical-entities",
      license: "CC0-1.0"
    };

    const assembled = assembleGlobalModelPack([
      { name: "open-english-wordnet-2026", facts: [curatedGood], lexicon: [], rules: [] },
      { name: "Wikidata-practical", facts: [noisyBackEdge, selfLoop], lexicon: [], rules: [] }
    ]);

    expect(assembled.pack.license).toBeDefined();
    expect(assembled.pack.license).toContain(PERMISSIVE_GLOBAL_MODEL_LICENSE_EXPRESSION);
    expect(assembled.pack.license).not.toContain(CONCEPTNET_LICENSE);
    expect(assembled.pack.license?.toLowerCase()).not.toContain("by-sa");

    expect(assembled.isACycleStats).toEqual({
      totalIsAFacts: 3,
      selfLoopsRemoved: 1,
      cycleEdgesRemoved: 1,
      sccCountBefore: 1,
      largestSccBefore: 2,
      remainingCycles: 0
    });
    expect(assembled.quarantinedIsAFacts.map((f) => f.id)).toEqual([
      "l1.noisy.vessel-mug",
      "l1.noisy.self-loop"
    ]);
    expect(assembled.pack.facts.map((f) => f.id)).toEqual(["l1.curated.mug-vessel"]);
  });
});
