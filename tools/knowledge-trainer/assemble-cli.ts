import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "../../packages/contracts/src/connections.ts";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePack,
  KnowledgePackDigestInput
} from "../../packages/contracts/src/connections.ts";
import {
  AUTH_PORTAL_VALID_PASSCODE,
  SyntheticWorld,
  createAuthDetourPortalBenchmark,
  createCatalogStoreABenchmark,
  createCatalogStoreBBenchmark,
  createFormSubmissionBenchmark,
  createPaginatedDirectoryBenchmark
} from "../../packages/fluxiq/src/runtime/connections/benchmarks/index.ts";
import {
  compileKnowledgeBase,
  runChunkedSymbolicLoop,
  verifyKnowledgeBase
} from "../../packages/fluxiq/src/runtime/connections/index.ts";
import { buildSharedBenchmarkDomainPack } from "../../packages/fluxiq/src/runtime/connections/planner/tests/shared-l2-pack.ts";
import {
  assembleGlobalModelV1,
  extractWordNetKnowledge,
  fetchOewnSynsets,
  fetchSchemaOrgJsonLd,
  parseSchemaOrgOntology
} from "./dataset-assembly/index.ts";

const DEFAULT_OUTPUT_PATH = path.resolve(
  process.cwd(),
  "packages/fluxiq/src/runtime/connections/global-model/trained-v1.json"
);

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function rebaseSharedL2Pack(globalPackId: string): KnowledgePack {
  const base = buildSharedBenchmarkDomainPack();
  const payload: KnowledgePackDigestInput = {
    schemaVersion: base.schemaVersion,
    id: base.id,
    version: base.version,
    name: base.name,
    ...(base.description !== undefined ? { description: base.description } : {}),
    layer: base.layer,
    ...(base.environmentId !== undefined ? { environmentId: base.environmentId } : {}),
    ...(base.license !== undefined ? { license: base.license } : {}),
    ...(base.createdAtMs !== undefined ? { createdAtMs: base.createdAtMs } : {}),
    dependsOn: [globalPackId],
    facts: [...base.facts],
    lexicon: [...base.lexicon],
    rules: [...base.rules],
    ...(base.metadata !== undefined ? { metadata: base.metadata } : {})
  };
  return knowledgePackSchema.parse({
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  });
}

export function runFiveEnvironmentVerification(globalPack: KnowledgePack): {
  readonly passedCount: number;
  readonly totalCount: number;
  readonly medianDecisionMs: number;
  readonly totalDecisions: number;
  readonly verifierErrors: number;
  readonly perScenario: readonly {
    readonly id: string;
    readonly passed: boolean;
    readonly decisions: number;
    readonly medianDecisionMs: number;
  }[];
} {
  const sharedL2 = rebaseSharedL2Pack(globalPack.id);
  const catalogGoal: GoalSpec = {
    id: "purchase-cheapest-available-drinkware",
    kind: "achieve_facts",
    facts: [whenClause(atom("workflow_status", lit("completed")))],
    constraints: [{ field: "available", operator: "eq", value: lit(true) }],
    select: { targetVar: "item", orderBy: "price", direction: "asc" }
  };

  const scenarios = [
    { scenario: createCatalogStoreABenchmark(), goal: catalogGoal, allowLasting: true },
    { scenario: createCatalogStoreBBenchmark(), goal: catalogGoal, allowLasting: true },
    {
      scenario: createAuthDetourPortalBenchmark(),
      goal: {
        id: "open-restricted-ledger",
        kind: "achieve_facts" as const,
        facts: [whenClause(atom("node_attr", v("summary", "nodeId"), lit("status"), lit("verified")))],
        inputBindings: {
          targetQuery: "treasury ledger",
          passcode: AUTH_PORTAL_VALID_PASSCODE
        }
      },
      allowLasting: false
    },
    {
      scenario: createFormSubmissionBenchmark(),
      goal: {
        id: "submit-dispatch-request",
        kind: "achieve_facts" as const,
        facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("confirmed")))],
        inputBindings: {
          requester: "Jordan Vance",
          department: "OPS-42",
          notes: "Deliver to loading dock B"
        }
      },
      allowLasting: false
    },
    {
      scenario: createPaginatedDirectoryBenchmark(),
      goal: {
        id: "extract-and-triage-directory",
        kind: "sequence" as const,
        steps: [
          {
            id: "extract-all-incidents",
            kind: "extract_data" as const,
            fields: ["id", "label", "status", "category"]
          },
          {
            id: "triage-urgent-incident",
            kind: "achieve_facts" as const,
            facts: [whenClause(atom("node_attr", v("banner", "nodeId"), lit("status"), lit("triaged")))],
            inputBindings: { targetQuery: "urgent" }
          }
        ]
      },
      allowLasting: false
    }
  ];

  const allTimings: number[] = [];
  const perScenario: {
    readonly id: string;
    readonly passed: boolean;
    readonly decisions: number;
    readonly medianDecisionMs: number;
  }[] = [];
  let verifierErrors = 0;

  for (const { scenario, goal, allowLasting } of scenarios) {
    const verification = verifyKnowledgeBase([globalPack, sharedL2], scenario.environment, {
      rejectShadowedRules: true
    });
    verifierErrors += verification.issues.filter((issue) => issue.severity === "error").length;

    const kb = compileKnowledgeBase([globalPack, sharedL2], scenario.environment);
    const world = new SyntheticWorld(scenario.environment, scenario.worldSpec);
    const run = runChunkedSymbolicLoop({
      environment: scenario.environment,
      world,
      kb,
      goal,
      allowLasting
    });

    for (const step of run.steps) {
      allTimings.push(step.decisionMs);
    }

    perScenario.push({
      id: scenario.id,
      passed: run.status === "achieved" && world.currentScreen() === scenario.expectedFinalScreen,
      decisions: run.steps.length,
      medianDecisionMs: Math.round(run.medianDecisionMs * 1000) / 1000
    });
  }

  return {
    passedCount: perScenario.filter((s) => s.passed).length,
    totalCount: perScenario.length,
    medianDecisionMs: Math.round(computeMedian(allTimings) * 1000) / 1000,
    totalDecisions: allTimings.length,
    verifierErrors,
    perScenario
  };
}

export type AssembleCliOptions = {
  readonly outputPath?: string;
  readonly forceRefresh?: boolean;
  readonly write?: (text: string) => void;
};

/**
 * Fetches official Schema.org JSON-LD (Apache 2.0) and Open English WordNet YAML (CC BY 4.0),
 * runs deterministic zero-LLM assembly + Static Knowledge Verifier + 5-environment benchmark,
 * and writes `trained-v1.json`.
 */
export async function runAssembleCli(options: AssembleCliOptions = {}): Promise<void> {
  const outputPath = options.outputPath ?? DEFAULT_OUTPUT_PATH;
  const log =
    options.write ??
    ((text: string) => {
      process.stdout.write(`${text}\n`);
    });

  const fetchStartMs = performance.now();
  const [schemaDoc, oewnSynsets] = await Promise.all([
    fetchSchemaOrgJsonLd(
      options.forceRefresh !== undefined ? { forceRefresh: options.forceRefresh } : {}
    ),
    fetchOewnSynsets(
      options.forceRefresh !== undefined ? { forceRefresh: options.forceRefresh } : {}
    )
  ]);
  const fetchElapsedMs = performance.now() - fetchStartMs;

  const parseStartMs = performance.now();
  const schemaOrg = parseSchemaOrgOntology(schemaDoc);
  const wordNet = extractWordNetKnowledge(oewnSynsets);
  const assembled = assembleGlobalModelV1({ schemaOrg, wordNet });
  const parseElapsedMs = performance.now() - parseStartMs;

  const serialized = `${JSON.stringify(assembled.pack, null, 2)}\n`;
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, serialized, "utf8");

  // Measure cold JSON load + Zod parse + KB compile latency
  const loadStartMs = performance.now();
  const reloadedText = await readFile(outputPath, "utf8");
  const reloadedPack = knowledgePackSchema.parse(JSON.parse(reloadedText));
  const compiledSolo = compileKnowledgeBase([reloadedPack]);
  const loadAndCompileMs = performance.now() - loadStartMs;

  const bench = runFiveEnvironmentVerification(reloadedPack);

  log("=== FluxIQ Global Model v1 — Zero-LLM ($0.00) Deterministic Assembly ===");
  log(`Output:                 ${outputPath}`);
  log(`Artifact size:          ${String(Buffer.byteLength(serialized, "utf8"))} bytes`);
  log(`Pack ID / Version:      ${reloadedPack.id} @ ${reloadedPack.version}`);
  log(`License:                ${reloadedPack.license ?? "unspecified"}`);
  log(`SHA-256 Digest:         ${reloadedPack.digest ?? "missing"}`);
  log(`Compiled Model Digest:  ${compiledSolo.modelDigest}`);
  log(
    `Facts (${String(assembled.stats.totalFacts)}):          v0=${String(assembled.stats.v0Facts)}, Schema.org=${String(assembled.stats.schemaOrgFactsAdded)}, OEWN=${String(assembled.stats.wordNetFactsAdded)}, deduped=${String(assembled.stats.duplicateFactsDropped)}`
  );
  log(
    `Lexicon (${String(assembled.stats.totalLexiconEntries)}):        v0=${String(assembled.stats.v0LexiconEntries)}, Schema.org=${String(assembled.stats.schemaOrgLexiconAdded)}, OEWN=${String(assembled.stats.wordNetLexiconAdded)}, deduped=${String(assembled.stats.duplicateLexiconDropped)}`
  );
  log(`Stratified L1 Rules:    ${String(assembled.stats.totalRules)}`);
  log(
    `Domain Filter Drops:    facts=${String(assembled.stats.filteredDomainFactsDropped)}, lexiconEntries=${String(assembled.stats.filteredDomainLexiconDropped)}, phrases=${String(assembled.stats.filteredDomainPhrasesDropped)}`
  );
  log(
    `Static Verifier:        ok=${String(assembled.verification.ok)} (errors=${String(assembled.stats.verifierErrors)}, warnings=${String(assembled.stats.verifierWarnings)})`
  );
  log(
    `Timings:                fetch=${fetchElapsedMs.toFixed(1)}ms, assemble=${parseElapsedMs.toFixed(1)}ms, load+compile=${loadAndCompileMs.toFixed(2)}ms`
  );
  log(
    `5-Env Benchmark:        ${String(bench.passedCount)}/${String(bench.totalCount)} PASS | decisions=${String(bench.totalDecisions)} | median=${bench.medianDecisionMs.toFixed(3)}ms | verifierErrors=${String(bench.verifierErrors)} | llmCalls=0`
  );
  for (const row of bench.perScenario) {
    log(
      `  - ${row.id}: ${row.passed ? "PASS" : "FAIL"} (${String(row.decisions)} decisions, median ${row.medianDecisionMs.toFixed(3)}ms)`
    );
  }

  if (bench.passedCount !== bench.totalCount || bench.verifierErrors > 0) {
    throw new Error(
      `assemble_cli.benchmark_failed:passed=${String(bench.passedCount)}/${String(bench.totalCount)},verifierErrors=${String(bench.verifierErrors)}`
    );
  }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  const forceRefresh = process.argv.includes("--refresh");
  await runAssembleCli({ forceRefresh });
}
