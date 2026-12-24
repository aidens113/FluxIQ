// Builds the normalized Global/L1 model into one SQLite file with zero LLM calls. Public
// corpora and standards are consumed by this offline training tool only; every stored record
// is converted to FluxIQ's internal fact, lexicon and rule contracts with source provenance.
//
//   node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts
//
// The output is a generated artifact under `.fluxiq/models/` (gitignored), never committed.

import { rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  computeKnowledgePackDigest,
  knowledgeFactSchema,
  knowledgePackSchema
} from "../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  KnowledgeFact,
  KnowledgePack,
  KnowledgePackDigestInput
} from "../../packages/contracts/src/connections.ts";
import {
  openLayeredModelDatabase,
  writeKnowledgePackToModelDb
} from "../../packages/fluxiq/src/framework/persistence/automation/connections/model-db/index.ts";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V1 } from "../../packages/fluxiq/src/runtime/connections/global-model/index.ts";
import { verifyKnowledgeBase } from "../../packages/fluxiq/src/runtime/connections/index.ts";
import { runFiveEnvironmentVerification } from "./assemble-cli.ts";
import {
  buildUiWorkflowPack,
  buildCuratedPurchaseFrame,
  buildInteractionTaxonomy,
  buildIso4217CurrencyPack,
  buildWikidataPracticalPack,
  buildUnitsAndMeasurements,
  normalizeIsoCountryName,
  fetchConceptNetAssertions,
  fetchIso4217ListOne,
  fetchOewnArchive,
  fetchVerbNetArchive,
  fetchWikidataPracticalEntities,
  loadFullSchemaOrg,
  loadConceptNetAssertions,
  parseVerbNetArchiveBuffer,
  CONCEPTNET_5_7_SOURCE,
  CONCEPTNET_LICENSE,
  ISO_4217_LIST_ONE_LICENSE,
  ISO_4217_LIST_ONE_SOURCE,
  OEWN_2026_SOURCE,
  parseOewnArchiveBuffer,
  SCHEMA_ORG_FULL_SOURCE,
  VERBNET_3_4_SOURCE,
  VERBNET_3_X_LICENSE,
  WIKIDATA_PRACTICAL_SOURCE,
  WIKIDATA_STRUCTURED_DATA_LICENSE
} from "./full-global/index.ts";

export const GLOBAL_MODEL_DB_PACK_ID = "fluxiq.global-model.v2";
export const DEFAULT_GLOBAL_MODEL_DB_PATH = path.resolve(process.cwd(), ".fluxiq", "models", "global-model.sqlite");

/** How many lookups each latency probe runs, so a median means something. */
const LOOKUP_PROBE_ROUNDS = 200;

/** Sources too large for the in-memory planner; the database serves them through indexed lookups. */
const LOOKUP_ONLY_SOURCES: ReadonlySet<string> = new Set([
  OEWN_2026_SOURCE,
  SCHEMA_ORG_FULL_SOURCE,
  CONCEPTNET_5_7_SOURCE,
  VERBNET_3_4_SOURCE,
  WIKIDATA_PRACTICAL_SOURCE
]);

type SourceCounts = { readonly facts: number; readonly lexicon: number; readonly rules: number };

export type BuildGlobalDbResult = {
  readonly outputPath: string;
  readonly pack: KnowledgePack;
  readonly sources: Readonly<Record<string, SourceCounts>>;
  readonly duplicatesMerged: { readonly facts: number; readonly lexicon: number; readonly rules: number };
  readonly verifierErrors: number;
  readonly fileSizeBytes: number;
  readonly timingsMs: Readonly<Record<string, number>>;
  readonly lookupMedianMs: Readonly<Record<string, number>>;
  readonly benchmark: ReturnType<typeof runFiveEnvironmentVerification>;
};

/** One fact per predicate and argument list, whichever source contributed it first. */
function factKey(fact: KnowledgeFact): string {
  return `${fact.predicate}|${JSON.stringify(fact.args)}`;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function compareSourceValues(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function mergeMetadataValue(left: string | undefined, right: string | undefined): string | undefined {
  const values = [...new Set([left, right].flatMap((value) => value?.split(" | ").filter(Boolean) ?? []))]
    .sort(compareSourceValues);
  return values.length > 0 ? values.join(" | ") : undefined;
}

function sourceIncludes(metadata: string | undefined, source: string): boolean {
  return metadata?.split(" | ").includes(source) === true;
}

async function timeLookups(run: (round: number) => Promise<unknown>): Promise<number> {
  const samples: number[] = [];
  for (let round = 0; round < LOOKUP_PROBE_ROUNDS; round += 1) {
    const startedAt = performance.now();
    await run(round);
    samples.push(performance.now() - startedAt);
  }
  return Math.round(median(samples) * 1000) / 1000;
}

type MergeInput = {
  readonly name: string;
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly rules: readonly ConnectionRule[];
};

function mergeSources(inputs: readonly MergeInput[]): {
  readonly facts: KnowledgeFact[];
  readonly lexicon: ConceptLexiconEntry[];
  readonly rules: ConnectionRule[];
  readonly sources: Record<string, SourceCounts>;
  readonly duplicatesMerged: { facts: number; lexicon: number; rules: number };
} {
  const facts: KnowledgeFact[] = [];
  const lexicon: ConceptLexiconEntry[] = [];
  const rules: ConnectionRule[] = [];
  const factIndexByKey = new Map<string, number>();
  const factKeyById = new Map<string, string>();
  const lexiconIndexById = new Map<string, number>();
  const seenRules = new Set<string>();
  const sources: Record<string, SourceCounts> = {};
  const duplicatesMerged = { facts: 0, lexicon: 0, rules: 0 };

  for (const input of inputs) {
    let addedFacts = 0;
    let addedLexicon = 0;
    let addedRules = 0;
    for (const fact of input.facts) {
      const key = factKey(fact);
      const existingIndex = factIndexByKey.get(key);
      if (existingIndex !== undefined) {
        duplicatesMerged.facts += 1;
        const existing = facts[existingIndex];
        if (existing !== undefined) {
          facts[existingIndex] = knowledgeFactSchema.parse({
            ...existing,
            ...(mergeMetadataValue(existing.source, fact.source) !== undefined ? { source: mergeMetadataValue(existing.source, fact.source) } : {}),
            ...(mergeMetadataValue(existing.license, fact.license) !== undefined ? { license: mergeMetadataValue(existing.license, fact.license) } : {})
          });
        }
        continue;
      }
      const existingKey = factKeyById.get(fact.id);
      if (existingKey !== undefined && existingKey !== key) {
        throw new Error(`build_global_db.duplicate_fact_id_conflict:${fact.id}`);
      }
      factIndexByKey.set(key, facts.length);
      factKeyById.set(fact.id, key);
      facts.push(fact);
      addedFacts += 1;
    }
    for (const entry of input.lexicon) {
      const existingIndex = lexiconIndexById.get(entry.id);
      if (existingIndex !== undefined) {
        duplicatesMerged.lexicon += 1;
        const existing = lexicon[existingIndex];
        if (existing !== undefined) {
          if (existing.concept !== entry.concept) {
            throw new Error(`build_global_db.duplicate_lexicon_id_conflict:${entry.id}`);
          }
          lexicon[existingIndex] = {
            ...existing,
            surfaceForms: [...new Set([...existing.surfaceForms, ...entry.surfaceForms])].sort(compareSourceValues),
            ...(existing.negatesConcepts !== undefined || entry.negatesConcepts !== undefined
              ? { negatesConcepts: [...new Set([...(existing.negatesConcepts ?? []), ...(entry.negatesConcepts ?? [])])].sort(compareSourceValues) }
              : {}),
            ...(existing.synonyms !== undefined || entry.synonyms !== undefined
              ? { synonyms: [...new Set([...(existing.synonyms ?? []), ...(entry.synonyms ?? [])])].sort(compareSourceValues) }
              : {}),
            ...(existing.matchWeight !== undefined || entry.matchWeight !== undefined
              ? { matchWeight: Math.max(existing.matchWeight ?? 0, entry.matchWeight ?? 0) }
              : {}),
            ...(mergeMetadataValue(existing.source, entry.source) !== undefined ? { source: mergeMetadataValue(existing.source, entry.source) } : {}),
            ...(mergeMetadataValue(existing.license, entry.license) !== undefined ? { license: mergeMetadataValue(existing.license, entry.license) } : {})
          };
        }
        continue;
      }
      lexiconIndexById.set(entry.id, lexicon.length);
      lexicon.push(entry);
      addedLexicon += 1;
    }
    for (const rule of input.rules) {
      if (seenRules.has(rule.id)) {
        duplicatesMerged.rules += 1;
        continue;
      }
      seenRules.add(rule.id);
      rules.push(rule);
      addedRules += 1;
    }
    sources[input.name] = { facts: addedFacts, lexicon: addedLexicon, rules: addedRules };
  }
  return { facts, lexicon, rules, sources, duplicatesMerged };
}

export type BuildGlobalDbOptions = {
  readonly outputPath?: string;
  readonly forceRefresh?: boolean;
  readonly write?: (text: string) => void;
};

/** Downloads, merges, verifies, writes and benchmarks the full-scale Global Model database. */
export async function buildGlobalModelDatabase(options: BuildGlobalDbOptions = {}): Promise<BuildGlobalDbResult> {
  const outputPath = options.outputPath ?? DEFAULT_GLOBAL_MODEL_DB_PATH;
  const log = options.write ?? ((text: string) => void process.stdout.write(`${text}\n`));
  const refresh = options.forceRefresh !== undefined ? { forceRefresh: options.forceRefresh } : {};
  const timingsMs: Record<string, number> = {};
  const mark = (label: string, startedAt: number): void => {
    timingsMs[label] = Math.round(performance.now() - startedAt);
    const heapMb = Math.round(process.memoryUsage().heapUsed / 1048576);
    log(`  step ${label}: ${String(timingsMs[label])} ms, heap ${String(heapMb)} MB`);
  };

  let startedAt = performance.now();
  const [oewnZip, schemaOrg, conceptNetPath, verbNetZip, wikidataEntities, isoXml] = await Promise.all([
    fetchOewnArchive(refresh),
    loadFullSchemaOrg(refresh),
    fetchConceptNetAssertions(refresh),
    fetchVerbNetArchive(refresh),
    fetchWikidataPracticalEntities(refresh),
    fetchIso4217ListOne(refresh)
  ]);
  mark("downloadSourceInputs", startedAt);

  startedAt = performance.now();
  const oewn = parseOewnArchiveBuffer(oewnZip);
  const conceptNet = await loadConceptNetAssertions(conceptNetPath);
  const verbNet = parseVerbNetArchiveBuffer(verbNetZip);
  const wikidata = buildWikidataPracticalPack(wikidataEntities);
  const countryNodeByName = new Map<string, string>();
  for (const entity of wikidataEntities) {
    if (entity.family === "country" && entity.alpha2 !== undefined) {
      countryNodeByName.set(normalizeIsoCountryName(entity.label), `country_${entity.alpha2.toLowerCase()}`);
    }
  }
  const iso4217 = buildIso4217CurrencyPack(isoXml, { countryNodeByName });
  const units = buildUnitsAndMeasurements();
  const ui = buildUiWorkflowPack();
  const interaction = buildInteractionTaxonomy();
  const purchaseFrameFacts = buildCuratedPurchaseFrame();
  mark("parse", startedAt);

  startedAt = performance.now();
  const merged = mergeSources([
    { name: "core-v1", facts: FLUXIQ_GLOBAL_MODEL_V1.facts, lexicon: FLUXIQ_GLOBAL_MODEL_V1.lexicon, rules: FLUXIQ_GLOBAL_MODEL_V1.rules },
    { name: "ui-workflow", facts: ui.facts, lexicon: ui.lexicon, rules: ui.allGlobalRules },
    { name: "units", facts: units.facts, lexicon: units.lexicon, rules: [] },
    { name: "interaction-taxonomy", facts: interaction.facts, lexicon: interaction.lexicon, rules: [] },
    { name: "purchase-frame", facts: purchaseFrameFacts, lexicon: [], rules: [] },
    { name: "ISO-4217", facts: iso4217.facts, lexicon: iso4217.lexicon, rules: [] },
    { name: "VerbNet-3.4", facts: verbNet.facts, lexicon: verbNet.lexicon, rules: [] },
    { name: "Wikidata-practical", facts: wikidata.facts, lexicon: wikidata.lexicon, rules: [] },
    { name: "schema-org", facts: schemaOrg.facts, lexicon: schemaOrg.lexicon, rules: [] },
    { name: "open-english-wordnet-2026", facts: oewn.facts, lexicon: oewn.lexicon, rules: [] },
    { name: "ConceptNet-5.7.0", facts: conceptNet.facts, lexicon: conceptNet.lexicon, rules: [] }
  ]);
  const payload: KnowledgePackDigestInput = {
    schemaVersion: FLUXIQ_GLOBAL_MODEL_V1.schemaVersion,
    id: GLOBAL_MODEL_DB_PACK_ID,
    version: "2.0.0",
    name: "FluxIQ Global Model v2 (full scale)",
    description:
      "One normalized, domain-neutral FluxIQ node model per layer. External data is used only as offline training/testing input; the runtime receives internal facts and relations from this SQLite model.",
    layer: "l1_global",
    license: [
      `${CONCEPTNET_5_7_SOURCE}: ConceptNet contributors, https://conceptnet.io, ${CONCEPTNET_LICENSE} (https://creativecommons.org/licenses/by-sa/4.0/); ConceptNet-derived facts and the combined knowledge database retain the share-alike terms.`,
      `${VERBNET_3_4_SOURCE}: VerbNet 3.0/3.X Copyright 2009 by University of Colorado. All rights reserved. THIS SOFTWARE AND DATABASE IS PROVIDED \"AS IS\" AND THE UNIVERSITY OF COLORADO MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR IMPLIED. BY WAY OF EXAMPLE, BUT NOT LIMITATION, UNIVERSITY OF COLORADO MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANTABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR OTHER RIGHTS. Reference: Karin Kipper, Anna Korhonen, Neville Ryant, Martha Palmer, A Large-scale Classification of English Verbs, Language Resources and Evaluation Journal, 42(1), 21-40, 2008. ${VERBNET_3_X_LICENSE}: https://verbs.colorado.edu/verbnet_downloads/downloads.html`,
      `${WIKIDATA_PRACTICAL_SOURCE}: structured data ${WIKIDATA_STRUCTURED_DATA_LICENSE} (https://creativecommons.org/publicdomain/zero/1.0/). ${ISO_4217_LIST_ONE_SOURCE}: ${ISO_4217_LIST_ONE_LICENSE}; https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html`,
      "Open English WordNet: CC BY 4.0 (https://github.com/globalwordnet/english-wordnet). Schema.org and FluxIQ-curated data: Apache-2.0 (https://schema.org/docs/terms.html). WAI-ARIA role and state names: W3C document terms at https://www.w3.org/policies/#copyright."
    ].join("\n"),
    facts: merged.facts,
    lexicon: merged.lexicon,
    rules: merged.rules
  };
  const pack = knowledgePackSchema.parse({ ...payload, digest: computeKnowledgePackDigest(payload) });
  mark("mergeAndDigest", startedAt);

  startedAt = performance.now();
  const verification = verifyKnowledgeBase([pack], SHARED_BENCHMARK_ENVIRONMENT);
  const verifierErrors = verification.issues.filter((issue) => issue.severity === "error").length;
  mark("staticVerifier", startedAt);
  if (verifierErrors > 0) {
    for (const issue of verification.issues.filter((entry) => entry.severity === "error")) log(`  verifier error: ${issue.code} ${issue.message}`);
    throw new Error(`build_global_db.verifier_failed:${String(verifierErrors)}`);
  }

  // The benchmark compiles the compact reasoning sources; the database stores the complete
  // model while the large corpus facts remain available through indexed SQLite lookups.
  const reasoningCore = knowledgePackSchema.parse({
    ...payload,
    id: `${GLOBAL_MODEL_DB_PACK_ID}.reasoning-core`,
    facts: merged.facts.filter((fact) => ![...LOOKUP_ONLY_SOURCES].some((source) => sourceIncludes(fact.source, source))),
    lexicon: merged.lexicon.filter((entry) => ![...LOOKUP_ONLY_SOURCES].some((source) => sourceIncludes(entry.source, source))),
    digest: undefined
  });

  startedAt = performance.now();
  const benchmark = runFiveEnvironmentVerification(reasoningCore);
  mark("fiveEnvironmentBenchmark", startedAt);

  if (benchmark.passedCount !== benchmark.totalCount) {
    throw new Error(`build_global_db.benchmark_failed:${String(benchmark.passedCount)}/${String(benchmark.totalCount)}`);
  }

  startedAt = performance.now();
  const stagedOutputPath = `${outputPath}.building-${String(process.pid)}.sqlite`;
  let fileSizeBytes = 0;
  const lookupMedianMs: Record<string, number> = {};
  let databasePromoted = false;
  try {
    await writeKnowledgePackToModelDb({ filePath: stagedOutputPath, pack, bulkMode: true });
    mark("writeStagedSqlite", startedAt);
    fileSizeBytes = (await stat(stagedOutputPath)).size;

    startedAt = performance.now();
    const db = await openLayeredModelDatabase({ globalPath: stagedOutputPath });
    mark("openReadOnly", startedAt);
    startedAt = performance.now();
    try {
      const concepts = ["mug", "cup", "vessel", "purchase", "delete", "available", "order", "invoice"];
      const tokenSets = [["buy"], ["sold", "out"], ["procure"], ["discard"], ["checkout"], ["flask"]];
      lookupMedianMs.factsForConcept = await timeLookups((round) => db.lookupFactsForConcept(concepts[round % concepts.length] ?? "mug", 50));
      lookupMedianMs.lexiconByTokens = await timeLookups((round) => db.lookupLexiconByTokens(tokenSets[round % tokenSets.length] ?? ["buy"]));
      lookupMedianMs.isAByArg0 = await timeLookups((round) => db.lookupFactsByPredicateAndArg0("is_a", concepts[round % concepts.length] ?? "mug"));
      lookupMedianMs.rulesByTriggers = await timeLookups(() => db.lookupRulesByTriggers({ predicates: ["phrase_concept", "child_of"] }));
    } finally {
      await db.close();
    }
    mark("lookupProbes", startedAt);

    startedAt = performance.now();
    await rename(stagedOutputPath, outputPath);
    databasePromoted = true;
    mark("promoteVerifiedSqlite", startedAt);
  } finally {
    if (!databasePromoted) {
      await Promise.all([
        rm(stagedOutputPath, { force: true }),
        rm(`${stagedOutputPath}-wal`, { force: true }),
        rm(`${stagedOutputPath}-shm`, { force: true })
      ]);
    }
  }

  log("=== FluxIQ Global Model v2: full-scale SQLite model database ($0.00, 0 LLM calls) ===");
  log(`Output:            ${outputPath}`);
  log(`File size:         ${(fileSizeBytes / 1048576).toFixed(1)} MB`);
  log(`Totals:            ${String(pack.facts.length)} facts, ${String(pack.lexicon.length)} lexicon entries, ${String(pack.rules.length)} rules`);
  for (const [name, counts] of Object.entries(merged.sources)) {
    log(`  ${name.padEnd(26)} +${String(counts.facts)} facts, +${String(counts.lexicon)} lexicon, +${String(counts.rules)} rules`);
  }
  log(`Duplicates merged: ${String(merged.duplicatesMerged.facts)} facts, ${String(merged.duplicatesMerged.lexicon)} lexicon, ${String(merged.duplicatesMerged.rules)} rules`);
  log(`OEWN 2026:         ${String(oewn.stats.totalWords)} words, ${String(oewn.stats.totalSynsets)} synsets`);
  log(`ConceptNet:        ${String(conceptNet.stats.matchedAssertions)} assertions, ${String(conceptNet.stats.facts)} normalized facts`);
  log(`VerbNet 3.4:       ${String(verbNet.stats.classes)} classes, ${String(verbNet.stats.frames)} frames, ${String(verbNet.stats.members)} verb members`);
  log(`Wikidata subset:   ${String(wikidata.stats.entities)} entities, ${String(wikidata.stats.countryCodes)} countries, ${String(wikidata.stats.regionCodes)} regions, ${String(wikidata.stats.fileFormats)} file formats`);
  log(`ISO 4217 List One: ${String(iso4217.stats.codes)} currency/fund codes, ${String(iso4217.stats.countries)} countries, published ${iso4217.stats.published ?? "unknown"}`);
  log(`Static Verifier:   ${verification.ok ? "ok" : "FAILED"} (${String(verifierErrors)} errors)`);
  log(`Timings (ms):      ${Object.entries(timingsMs).map(([key, value]) => `${key}=${String(value)}`).join(", ")}`);
  log(`Lookup median (ms over ${String(LOOKUP_PROBE_ROUNDS)} runs): ${Object.entries(lookupMedianMs).map(([key, value]) => `${key}=${value.toFixed(3)}`).join(", ")}`);
  log(`5-env benchmark:   ${String(benchmark.passedCount)}/${String(benchmark.totalCount)} PASS, median decision ${benchmark.medianDecisionMs.toFixed(3)} ms, 0 LLM calls`);

  return {
    outputPath,
    pack,
    sources: merged.sources,
    duplicatesMerged: merged.duplicatesMerged,
    verifierErrors,
    fileSizeBytes,
    timingsMs,
    lookupMedianMs,
    benchmark
  };
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  const outIndex = process.argv.indexOf("--out");
  const outputPath = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
  await buildGlobalModelDatabase({
    forceRefresh: process.argv.includes("--refresh"),
    ...(outputPath !== undefined ? { outputPath: path.resolve(outputPath) } : {})
  });
}
