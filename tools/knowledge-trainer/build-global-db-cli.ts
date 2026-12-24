// Builds the full-scale FluxIQ Global Model as a binary-indexed SQLite model database, with
// zero LLM calls and no paid services. Sources: Open English WordNet 2026 (CC BY 4.0), the
// domain-neutral part of Schema.org (Apache 2.0), units and conversions, and the curated
// UI/workflow concepts with universal L1 rules.
//
//   node --experimental-transform-types tools/knowledge-trainer/build-global-db-cli.ts
//
// The output is a generated artifact under `.fluxiq/models/` (gitignored), never committed.

import { stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  computeKnowledgePackDigest,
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
  buildUnitsAndMeasurements,
  fetchOewnArchive,
  loadFullSchemaOrg,
  OEWN_2026_SOURCE,
  parseOewnArchiveBuffer,
  SCHEMA_ORG_FULL_SOURCE
} from "./full-global/index.ts";

export const GLOBAL_MODEL_DB_PACK_ID = "fluxiq.global-model.v2";
export const DEFAULT_GLOBAL_MODEL_DB_PATH = path.resolve(process.cwd(), ".fluxiq", "models", "global-model.sqlite");

/** How many lookups each latency probe runs, so a median means something. */
const LOOKUP_PROBE_ROUNDS = 200;

/** Sources too large for the in-memory planner; the database serves them through indexed lookups. */
const LOOKUP_ONLY_SOURCES: ReadonlySet<string> = new Set([OEWN_2026_SOURCE, SCHEMA_ORG_FULL_SOURCE]);

type SourceCounts = { readonly facts: number; readonly lexicon: number; readonly rules: number };

export type BuildGlobalDbResult = {
  readonly outputPath: string;
  readonly pack: KnowledgePack;
  readonly sources: Readonly<Record<string, SourceCounts>>;
  readonly duplicatesDropped: { readonly facts: number; readonly lexicon: number; readonly rules: number };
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
  readonly duplicatesDropped: { facts: number; lexicon: number; rules: number };
} {
  const facts: KnowledgeFact[] = [];
  const lexicon: ConceptLexiconEntry[] = [];
  const rules: ConnectionRule[] = [];
  const seenFacts = new Set<string>();
  const seenFactIds = new Set<string>();
  const seenLexicon = new Set<string>();
  const seenRules = new Set<string>();
  const sources: Record<string, SourceCounts> = {};
  const duplicatesDropped = { facts: 0, lexicon: 0, rules: 0 };

  for (const input of inputs) {
    let addedFacts = 0;
    let addedLexicon = 0;
    let addedRules = 0;
    for (const fact of input.facts) {
      const key = factKey(fact);
      if (seenFacts.has(key) || seenFactIds.has(fact.id)) {
        duplicatesDropped.facts += 1;
        continue;
      }
      seenFacts.add(key);
      seenFactIds.add(fact.id);
      facts.push(fact);
      addedFacts += 1;
    }
    for (const entry of input.lexicon) {
      if (seenLexicon.has(entry.id)) {
        duplicatesDropped.lexicon += 1;
        continue;
      }
      seenLexicon.add(entry.id);
      lexicon.push(entry);
      addedLexicon += 1;
    }
    for (const rule of input.rules) {
      if (seenRules.has(rule.id)) {
        duplicatesDropped.rules += 1;
        continue;
      }
      seenRules.add(rule.id);
      rules.push(rule);
      addedRules += 1;
    }
    sources[input.name] = { facts: addedFacts, lexicon: addedLexicon, rules: addedRules };
  }
  return { facts, lexicon, rules, sources, duplicatesDropped };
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
  const [oewnZip, schemaOrg] = await Promise.all([fetchOewnArchive(refresh), loadFullSchemaOrg(refresh)]);
  mark("downloadAndSchemaOrg", startedAt);

  startedAt = performance.now();
  const oewn = parseOewnArchiveBuffer(oewnZip);
  const units = buildUnitsAndMeasurements();
  const ui = buildUiWorkflowPack();
  mark("parse", startedAt);

  startedAt = performance.now();
  const merged = mergeSources([
    { name: "core-v1", facts: FLUXIQ_GLOBAL_MODEL_V1.facts, lexicon: FLUXIQ_GLOBAL_MODEL_V1.lexicon, rules: FLUXIQ_GLOBAL_MODEL_V1.rules },
    { name: "ui-workflow", facts: ui.facts, lexicon: ui.lexicon, rules: ui.allGlobalRules },
    { name: "units", facts: units.facts, lexicon: units.lexicon, rules: [] },
    { name: "schema-org", facts: schemaOrg.facts, lexicon: schemaOrg.lexicon, rules: [] },
    { name: "open-english-wordnet-2026", facts: oewn.facts, lexicon: oewn.lexicon, rules: [] }
  ]);
  const payload: KnowledgePackDigestInput = {
    schemaVersion: FLUXIQ_GLOBAL_MODEL_V1.schemaVersion,
    id: GLOBAL_MODEL_DB_PACK_ID,
    version: "2.0.0",
    name: "FluxIQ Global Model v2 (full scale)",
    description:
      "Domain-neutral global knowledge assembled deterministically with zero LLM calls: Open English WordNet 2026, Schema.org, units and conversions, UI/workflow concepts and universal L1 rules.",
    layer: "l1_global",
    license: "CC-BY-4.0 (Open English WordNet) / Apache-2.0 (Schema.org, FluxIQ curated)",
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

  startedAt = performance.now();
  await writeKnowledgePackToModelDb({ filePath: outputPath, pack, bulkMode: true });
  mark("writeSqlite", startedAt);
  const fileSizeBytes = (await stat(outputPath)).size;

  startedAt = performance.now();
  const db = await openLayeredModelDatabase({ globalPath: outputPath });
  mark("openReadOnly", startedAt);
  startedAt = performance.now();
  const lookupMedianMs: Record<string, number> = {};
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

  // The in-memory planner reasons over the rules and the core, UI and units knowledge; the
  // ~100k WordNet and Schema.org facts are served by the database's indexed lookups instead.
  // Wiring the planner to query the database live is the next integration step.
  const reasoningCore = knowledgePackSchema.parse({
    ...payload,
    id: `${GLOBAL_MODEL_DB_PACK_ID}.reasoning-core`,
    facts: merged.facts.filter((fact) => !LOOKUP_ONLY_SOURCES.has(fact.source ?? "")),
    lexicon: merged.lexicon.filter((entry) => !LOOKUP_ONLY_SOURCES.has(entry.source ?? "")),
    digest: undefined
  });

  startedAt = performance.now();
  const benchmark = runFiveEnvironmentVerification(reasoningCore);
  mark("fiveEnvironmentBenchmark", startedAt);

  log("=== FluxIQ Global Model v2: full-scale SQLite model database ($0.00, 0 LLM calls) ===");
  log(`Output:            ${outputPath}`);
  log(`File size:         ${(fileSizeBytes / 1048576).toFixed(1)} MB`);
  log(`Totals:            ${String(pack.facts.length)} facts, ${String(pack.lexicon.length)} lexicon entries, ${String(pack.rules.length)} rules`);
  for (const [name, counts] of Object.entries(merged.sources)) {
    log(`  ${name.padEnd(26)} +${String(counts.facts)} facts, +${String(counts.lexicon)} lexicon, +${String(counts.rules)} rules`);
  }
  log(`Duplicates dropped: ${String(merged.duplicatesDropped.facts)} facts, ${String(merged.duplicatesDropped.lexicon)} lexicon, ${String(merged.duplicatesDropped.rules)} rules`);
  log(`OEWN 2026:         ${String(oewn.stats.totalWords)} words, ${String(oewn.stats.totalSynsets)} synsets`);
  log(`Static Verifier:   ${verification.ok ? "ok" : "FAILED"} (${String(verifierErrors)} errors)`);
  log(`Timings (ms):      ${Object.entries(timingsMs).map(([key, value]) => `${key}=${String(value)}`).join(", ")}`);
  log(`Lookup median (ms over ${String(LOOKUP_PROBE_ROUNDS)} runs): ${Object.entries(lookupMedianMs).map(([key, value]) => `${key}=${value.toFixed(3)}`).join(", ")}`);
  log(`5-env benchmark:   ${String(benchmark.passedCount)}/${String(benchmark.totalCount)} PASS, median decision ${benchmark.medianDecisionMs.toFixed(3)} ms, 0 LLM calls`);
  if (benchmark.passedCount !== benchmark.totalCount) {
    throw new Error(`build_global_db.benchmark_failed:${String(benchmark.passedCount)}/${String(benchmark.totalCount)}`);
  }

  return {
    outputPath,
    pack,
    sources: merged.sources,
    duplicatesDropped: merged.duplicatesDropped,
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
