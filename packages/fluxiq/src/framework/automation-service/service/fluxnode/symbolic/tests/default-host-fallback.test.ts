import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ConnectionRule, GoalSpec, RuleProvenance } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { createFxkmBuilder, openFxkmLayeredStore } from "@fluxiq/fxkm";
import { encodeRuleForFxkm } from "../../../../../persistence/automation/connections/model-db/index.ts";
import {
  compileKnowledgeBase,
  ingestEnvironmentView,
  MAX_PROSE_GROUNDING_CHARS,
  runStratifiedInference
} from "../../../../../../runtime/connections/index.ts";
import {
  buildFieldAliasKb,
  buildTriggeredFallbackKb,
  type FallbackKbCache
} from "../default-host-fallback.ts";

const FIELD_ALIAS_TOTAL = 90;
const ACTION_POLICY_TOTAL = 72;

const TEST_ENV = defineEnvironment({
  id: "fallback-limit-test-env",
  title: "Fallback Limit Test Environment",
  runtime: "fallback-limit-test-env",
  attributes: {
    label: { weight: 4 }
  },
  identity: {
    idFrom: ["label"]
  },
  actions: {
    activate: {
      description: "Activate a control.",
      params: z.object({ target: environmentNodeId() })
    }
  },
  guidance: {
    instructions: "Operate controls in the test environment."
  }
});

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function openPopulatedFxkmStore() {
  const dir = await mkdtemp(path.join(tmpdir(), "fxkm-fallback-limit-"));
  const l1Path = path.join(dir, "l1.fxkm");
  const builder = createFxkmBuilder({ layer: "l1_global" });

  for (let i = 0; i < FIELD_ALIAS_TOTAL; i += 1) {
    const suffix = String(i).padStart(3, "0");
    const aliasName =
      i === 80
        ? "repo"
        : i === 81
          ? "launch_date"
          : i === 82
            ? "voters"
            : `alias_field_${suffix}`;
    const canonicalName =
      i === 80
        ? "title"
        : i === 81
          ? "date"
          : i === 82
            ? "count"
            : `canonical_field_${suffix}`;
    builder.pushFact({
      predicate: "field_alias",
      arg0: aliasName,
      arg1: canonicalName,
      layer: "l1_global",
      evidenceGrade: "validated"
    });
  }

  for (let i = 0; i < ACTION_POLICY_TOTAL; i += 1) {
    const suffix = String(i).padStart(3, "0");
    builder.pushFact({
      predicate: "action_alias",
      arg0: "activate",
      arg1: `canonical_action_${suffix}`,
      layer: "l1_global",
      evidenceGrade: "validated"
    });
    builder.pushFact({
      predicate: "action_risk",
      arg0: "activate",
      arg1: `risk_level_${suffix}`,
      layer: "l1_global",
      evidenceGrade: "validated"
    });
  }

  builder.finish(l1Path);
  const store = openFxkmLayeredStore({ l1Path });
  cleanups.push(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return store;
}

function litString(factArg: { readonly kind: string; readonly value?: unknown } | undefined): string | undefined {
  return factArg?.kind === "literal" && typeof factArg.value === "string" ? factArg.value : undefined;
}

describe("default-host-fallback FXKM lookup limits", () => {
  it("loads all >64 field_alias facts in buildFieldAliasKb without truncation", async () => {
    const store = await openPopulatedFxkmStore();
    const kb = buildFieldAliasKb(store, TEST_ENV);
    const aliases = kb.factsByPredicate.get("field_alias") ?? [];

    expect(aliases.length).toBe(FIELD_ALIAS_TOTAL);
    const byAlias = new Map<string, string>();
    for (const fact of aliases) {
      const from = litString(fact.args[0]);
      const to = litString(fact.args[1]);
      if (from !== undefined && to !== undefined) {
        byAlias.set(from, to);
      }
    }
    expect(byAlias.get("repo")).toBe("title");
    expect(byAlias.get("launch_date")).toBe("date");
    expect(byAlias.get("voters")).toBe("count");
    expect(byAlias.get("alias_field_000")).toBe("canonical_field_000");
    expect(byAlias.get("alias_field_089")).toBe("canonical_field_089");
  });

  it("loads all >64 field_alias, action_alias, and action_risk facts in buildTriggeredFallbackKb", async () => {
    const store = await openPopulatedFxkmStore();
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "n1",
          attributes: { label: "Sample item" },
          actions: ["activate"]
        }
      ]
    };
    const workingMemory = ingestEnvironmentView({
      environment: TEST_ENV,
      view
    });
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["repo", "launch_date", "voters"]
    };
    const emptyKb = compileKnowledgeBase([], TEST_ENV);
    const emptyInference = runStratifiedInference({ kb: emptyKb, workingMemory });
    const cache: FallbackKbCache = {};
    const kb = buildTriggeredFallbackKb(
      store,
      TEST_ENV,
      goal,
      {
        kb: emptyKb,
        inferenceState: emptyInference,
        environment: TEST_ENV,
        workingMemory,
        goal
      },
      undefined,
      cache
    );

    const fieldAliases = kb.factsByPredicate.get("field_alias") ?? [];
    const actionAliases = kb.factsByPredicate.get("action_alias") ?? [];
    const actionRisks = kb.factsByPredicate.get("action_risk") ?? [];

    expect(fieldAliases.length).toBe(FIELD_ALIAS_TOTAL);
    expect(actionAliases.length).toBe(ACTION_POLICY_TOTAL);
    expect(actionRisks.length).toBe(ACTION_POLICY_TOTAL);

    const fieldAliasKeys = new Set(fieldAliases.map((fact) => litString(fact.args[0])));
    expect(fieldAliasKeys.has("repo")).toBe(true);
    expect(fieldAliasKeys.has("launch_date")).toBe(true);
    expect(fieldAliasKeys.has("voters")).toBe(true);
    expect(fieldAliasKeys.has("alias_field_089")).toBe(true);
  });
});

const TEST_PROVENANCE: RuleProvenance = {
  supportCount: 1,
  distinctContextCount: 1,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity: 1,
  recencyMs: 0,
  linguisticMatchStrength: 1,
  supportIds: ["test"],
  logicalCounterexampleIds: []
};

async function openLexiconPruningFxkmStore(extraRules: readonly ConnectionRule[] = []) {
  const dir = await mkdtemp(path.join(tmpdir(), "fxkm-fallback-lex-prune-"));
  const l1Path = path.join(dir, "l1.fxkm");
  const builder = createFxkmBuilder({ layer: "l1_global" });

  builder.pushFact({
    predicate: "negates",
    arg0: "unavailable",
    arg1: "available",
    layer: "l1_global",
    evidenceGrade: "validated"
  });
  builder.pushFact({
    predicate: "currency_kind",
    arg0: "PLN",
    layer: "l1_global",
    evidenceGrade: "validated"
  });
  builder.pushFact({
    predicate: "field_alias",
    arg0: "price",
    arg1: "cost",
    layer: "l1_global",
    evidenceGrade: "validated"
  });

  builder.pushLexicon({
    concept: "available",
    surfaceForms: ["in stock", "available"],
    polarity: "positive",
    partOfSpeech: "adjective",
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis"
  });
  builder.pushLexicon({
    concept: "unavailable",
    surfaceForms: ["out of stock", "sold out"],
    polarity: "negative",
    partOfSpeech: "adjective",
    negatesConcepts: ["available"],
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis"
  });
  builder.pushLexicon({
    concept: "title",
    surfaceForms: ["paper", "article", "title"],
    polarity: "neutral",
    partOfSpeech: "noun",
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis"
  });
  builder.pushLexicon({
    concept: "quantum",
    surfaceForms: ["quantum"],
    polarity: "neutral",
    partOfSpeech: "noun",
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis"
  });
  builder.pushLexicon({
    concept: "special_filter_topic",
    surfaceForms: ["astrophysics"],
    polarity: "neutral",
    partOfSpeech: "noun",
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis"
  });
  builder.pushLexicon({
    concept: "PLN",
    surfaceForms: ["PLN", "zl"],
    polarity: "neutral",
    partOfSpeech: "symbol",
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis"
  });

  const baseRules: readonly ConnectionRule[] = [
    {
      kind: "fact",
      id: "l1.rule.item-available-positive",
      name: "Propagate availability",
      stratum: 0,
      layer: "l1_global",
      evidenceGrade: "validated",
      provenance: TEST_PROVENANCE,
      when: [
        {
          atom: {
            predicate: "phrase_concept",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "literal", value: "available" },
              { kind: "literal", value: "positive" }
            ]
          },
          expectedTruth: "true"
        },
        {
          atom: {
            predicate: "child_of",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "variable", name: "parent", valueType: "nodeId" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: "item_available",
        args: [{ kind: "variable", name: "parent", valueType: "nodeId" }]
      },
      assertTruth: "true"
    },
    {
      kind: "fact",
      id: "l1.rule.container-price",
      name: "Propagate currency",
      stratum: 0,
      layer: "l1_global",
      evidenceGrade: "validated",
      provenance: TEST_PROVENANCE,
      when: [
        {
          atom: {
            predicate: "parsed_currency",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "variable", name: "amount", valueType: "number" },
              { kind: "variable", name: "currency", valueType: "string" }
            ]
          },
          expectedTruth: "true"
        },
        {
          atom: {
            predicate: "child_of",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "variable", name: "parent", valueType: "nodeId" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: "container_price",
        args: [
          { kind: "variable", name: "parent", valueType: "nodeId" },
          { kind: "variable", name: "amount", valueType: "number" },
          { kind: "variable", name: "currency", valueType: "string" }
        ]
      }
    },
    ...extraRules
  ];

  for (const rule of baseRules) {
    builder.pushRule(encodeRuleForFxkm(rule));
  }

  builder.finish(l1Path);
  const store = openFxkmLayeredStore({ l1Path });
  cleanups.push(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  return store;
}

function buildFallbackKbForTest(
  store: Awaited<ReturnType<typeof openLexiconPruningFxkmStore>>,
  view: EnvironmentView,
  goal: GoalSpec,
  activeBindings?: Readonly<Record<string, string>>
) {
  const workingMemory = ingestEnvironmentView({ environment: TEST_ENV, view });
  const emptyKb = compileKnowledgeBase([], TEST_ENV);
  const emptyInference = runStratifiedInference({ kb: emptyKb, workingMemory });
  const cache: FallbackKbCache = {};
  return buildTriggeredFallbackKb(
    store,
    TEST_ENV,
    goal,
    {
      kb: emptyKb,
      inferenceState: emptyInference,
      environment: TEST_ENV,
      workingMemory,
      goal
    },
    activeBindings,
    cache
  );
}

describe("default-host-fallback lexicon pruning", () => {
  const sampleView: EnvironmentView = {
    settled: true,
    nodes: [
      {
        ref: "parent",
        attributes: { label: "Quantum astrophysics paper" },
        children: [
          {
            ref: "child_avail",
            attributes: { label: "Available now or out of stock" },
            actions: ["activate"]
          }
        ]
      }
    ]
  };

  it("prunes unreferenced L1 dictionary and currency lexicon entries while keeping referenced phrase_concept, negatesConcepts, and matches_concept entries", async () => {
    const store = await openLexiconPruningFxkmStore();
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["title"],
      filter: {
        kind: "predicate",
        field: "title",
        operator: "matches_concept",
        value: { kind: "literal", value: "special_filter_topic" }
      }
    };

    const kb = buildFallbackKbForTest(store, sampleView, goal, { topic: "quantum" });
    const concepts = new Set(kb.lexicon.map((entry) => entry.concept));

    expect(concepts.has("available")).toBe(true);
    expect(concepts.has("unavailable")).toBe(true);
    expect(concepts.has("special_filter_topic")).toBe(true);
    expect(concepts.has("title")).toBe(false);
    expect(concepts.has("quantum")).toBe(false);
    expect(concepts.has("PLN")).toBe(false);
  });

  it("preserves currency lexicon entries when goal requests price or a field_alias of price", async () => {
    const store = await openLexiconPruningFxkmStore();
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["cost"]
    };

    const kb = buildFallbackKbForTest(store, sampleView, goal);
    const concepts = new Set(kb.lexicon.map((entry) => entry.concept));

    expect(concepts.has("PLN")).toBe(true);
    expect(concepts.has("title")).toBe(false);
  });

  it("skips lexicon pruning when a triggered rule uses an unconstrained variable in phrase_concept", async () => {
    const dynamicRule: ConnectionRule = {
      kind: "fact",
      id: "l1.rule.dynamic-phrase-var",
      name: "Observe any phrase concept",
      stratum: 0,
      layer: "l1_global",
      evidenceGrade: "validated",
      provenance: TEST_PROVENANCE,
      when: [
        {
          atom: {
            predicate: "phrase_concept",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "variable", name: "concept", valueType: "string" },
              { kind: "literal", value: "neutral" }
            ]
          },
          expectedTruth: "true"
        },
        {
          atom: {
            predicate: "child_of",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "variable", name: "parent", valueType: "nodeId" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: "any_phrase_seen",
        args: [{ kind: "variable", name: "parent", valueType: "nodeId" }]
      }
    };
    const store = await openLexiconPruningFxkmStore([dynamicRule]);
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["title"]
    };

    const kb = buildFallbackKbForTest(store, sampleView, goal, { topic: "quantum" });
    const concepts = new Set(kb.lexicon.map((entry) => entry.concept));

    expect(concepts.has("available")).toBe(true);
    expect(concepts.has("unavailable")).toBe(true);
    expect(concepts.has("title")).toBe(true);
    expect(concepts.has("quantum")).toBe(true);
    expect(concepts.has("PLN")).toBe(true);
  });

  it("skips kind/layer and pure addresses and caps long view prose while keeping goal/binding seeds uncapped", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fxkm-fallback-view-scan-"));
    const l1Path = path.join(dir, "l1.fxkm");
    const builder = createFxkmBuilder({ layer: "l1_global" });
    const makeConceptRule = (id: string, concept: string): ConnectionRule => ({
      kind: "fact",
      id,
      name: `Rule for ${concept}`,
      stratum: 0,
      layer: "l1_global",
      evidenceGrade: "validated",
      provenance: TEST_PROVENANCE,
      when: [
        {
          atom: {
            predicate: "phrase_concept",
            args: [
              { kind: "variable", name: "node", valueType: "nodeId" },
              { kind: "literal", value: concept },
              { kind: "literal", value: "neutral" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: `seen_${concept}`,
        args: [{ kind: "variable", name: "node", valueType: "nodeId" }]
      }
    });
    for (const [concept, surface] of [
      ["kind_noise", "kindnoiseword"],
      ["addr_noise", "addrnoiseword"],
      ["tail_noise", "tailnoiseword"],
      ["binding_tail", "bindingtailword"]
    ] as const) {
      builder.pushLexicon({
        concept,
        surfaceForms: [surface],
        polarity: "neutral",
        partOfSpeech: "noun",
        layer: "l1_global",
        evidenceGrade: "linguistic_hypothesis"
      });
      builder.pushRule(encodeRuleForFxkm(makeConceptRule(`l1.rule.${concept}`, concept)));
    }
    builder.finish(l1Path);
    const store = openFxkmLayeredStore({ l1Path });
    cleanups.push(async () => {
      store.close();
      await rm(dir, { recursive: true, force: true });
    });

    const scanEnv = defineEnvironment({
      id: "fallback-scan-filter-env",
      title: "Fallback Scan Filter Env",
      runtime: "neutral",
      attributes: {
        kind: { weight: 2, compare: "exact" },
        layer: { weight: 1, compare: "exact" },
        label: { weight: 4, compare: "text" },
        href: { weight: 2, compare: "exact" }
      },
      identity: { idFrom: ["label"] },
      actions: {
        activate: { description: "Activate", params: z.object({ target: environmentNodeId() }) }
      },
      guidance: { instructions: "Operate controls." }
    });
    const filler = "x".repeat(MAX_PROSE_GROUNDING_CHARS + 30);
    const view: EnvironmentView = {
      settled: true,
      nodes: [
        {
          ref: "n1",
          attributes: {
            kind: "kindnoiseword",
            layer: "kindnoiseword",
            href: "https://example.org/addrnoiseword/page",
            label: `${filler} tailnoiseword`
          },
          actions: ["activate"]
        }
      ]
    };
    const goal: GoalSpec = {
      kind: "extract_data",
      fields: ["title"],
      filter: {
        kind: "predicate",
        field: "title",
        operator: "matches_concept",
        value: { kind: "variable", name: "topic" }
      }
    };
    const workingMemory = ingestEnvironmentView({ environment: scanEnv, view });
    const emptyKb = compileKnowledgeBase([], scanEnv);
    const emptyInf = runStratifiedInference({ kb: emptyKb, workingMemory });
    const kb = buildTriggeredFallbackKb(
      store,
      scanEnv,
      goal,
      { kb: emptyKb, inferenceState: emptyInf, environment: scanEnv, workingMemory, goal },
      { topic: `${filler} bindingtailword` },
      {}
    );

    const concepts = new Set(kb.lexicon.map((entry) => entry.concept));
    expect(concepts.has("kind_noise")).toBe(false);
    expect(concepts.has("addr_noise")).toBe(false);
    expect(concepts.has("tail_noise")).toBe(false);
    // Goal/binding seeds remain uncapped even past MAX_PROSE_GROUNDING_CHARS.
    expect(kb.rulesById.has("l1.rule.binding_tail")).toBe(true);
  });

  const buildL1Rule = (id: string, concept: string): ConnectionRule => ({
    kind: "fact", id, name: `Rule for ${concept}`, stratum: 0, layer: "l1_global",
    evidenceGrade: "validated", provenance: TEST_PROVENANCE,
    when: [{ atom: { predicate: "phrase_concept", args: [{ kind: "variable", name: "node", valueType: "nodeId" }, { kind: "literal", value: concept }, { kind: "literal", value: "neutral" }] }, expectedTruth: "true" }],
    assert: { predicate: `seen_${concept}`, args: [{ kind: "variable", name: "node", valueType: "nodeId" }] }
  });

  it("loads negatesConcepts lexicon entries from L2, token lookup, and negates facts without resurrecting tombstoned entries", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fxkm-fallback-negates-"));
    const l1Path = path.join(dir, "l1.fxkm");
    const l2Path = path.join(dir, "l2.fxkm");
    const l1 = createFxkmBuilder({ layer: "l1_global" });
    l1.pushRule(encodeRuleForFxkm(buildL1Rule("l1.rule.search_submit", "search_submit")));
    l1.pushRule(encodeRuleForFxkm(buildL1Rule("l1.rule.next_page", "next_page")));
    l1.pushFact({ predicate: "negates", arg0: "not_next_page", arg1: "next_page", layer: "l1_global", evidenceGrade: "validated" });
    l1.pushLexicon({ concept: "not_next_page", surfaceForms: ["prev only"], polarity: "negative", negatesConcepts: ["next_page"], layer: "l1_global", evidenceGrade: "validated" });
    l1.pushLexicon({ concept: "not_search_token", surfaceForms: ["clear search"], polarity: "negative", negatesConcepts: ["search_submit"], layer: "l1_global", evidenceGrade: "validated" });
    l1.finish(l1Path);

    const l2 = createFxkmBuilder({ layer: "l2_environment" });
    l2.pushLexicon({ concept: "not_search_submit", surfaceForms: ["reset"], polarity: "negative", negatesConcepts: ["search_submit"], layer: "l2_environment", evidenceGrade: "validated" });
    l2.pushLexicon({ concept: "not_search_tomb", surfaceForms: ["discard"], polarity: "negative", negatesConcepts: ["search_submit"], layer: "l2_environment", evidenceGrade: "validated" });
    l2.finish(l2Path);

    const store = openFxkmLayeredStore({ l1Path, l2Paths: [l2Path] });
    cleanups.push(async () => {
      store.close();
      await rm(dir, { recursive: true, force: true });
    });
    store.tombstoneLexicon("not_search_tomb", "discard", "negative");
    const view: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "n1", attributes: { label: "Clear search and prev only" }, actions: ["activate"] }]
    };
    const goal: GoalSpec = { kind: "achieve_facts", facts: [{ atom: { predicate: "seen_search_submit", args: [] } }] };
    const kb = buildFallbackKbForTest(store, view, goal);
    const concepts = new Set(kb.lexicon.map((entry) => entry.concept));
    expect(concepts.has("not_search_submit")).toBe(true);
    expect(concepts.has("not_search_token")).toBe(true);
    expect(concepts.has("not_next_page")).toBe(true);
    expect(concepts.has("not_search_tomb")).toBe(false);
  });

  it("retrieves rules triggered by activeBindings keys and context keys even when absent from DOM text", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fxkm-fallback-keys-"));
    const l1Path = path.join(dir, "l1.fxkm");
    const builder = createFxkmBuilder({ layer: "l1_global" });
    const makeRule = (id: string, name: string, when: ConnectionRule["when"], assert: Extract<ConnectionRule, { kind: "fact" }>["assert"]): ConnectionRule => ({
      kind: "fact", id, name, stratum: 0, layer: "l1_global", evidenceGrade: "validated", provenance: TEST_PROVENANCE, when, assert
    });
    builder.pushRule(encodeRuleForFxkm(makeRule(
      "l1.rule.target_active_url", "Active target from context url",
      [
        { atom: { predicate: "input_binding", args: [{ kind: "literal", value: "targetQuery" }, { kind: "variable", name: "q", valueType: "string" }] } },
        { atom: { predicate: "context_matches", args: [{ kind: "literal", value: "url" }, { kind: "variable", name: "q", valueType: "string" }] } }
      ],
      { predicate: "target_active", args: [{ kind: "literal", value: true }] }
    )));
    builder.pushRule(encodeRuleForFxkm(makeRule(
      "l1.rule.search_entered", "Search query entered in value attribute",
      [
        { atom: { predicate: "input_binding", args: [{ kind: "literal", value: "searchQuery" }, { kind: "variable", name: "q", valueType: "string" }] } },
        { atom: { predicate: "matches_query", args: [{ kind: "variable", name: "f", valueType: "nodeId" }, { kind: "literal", value: "value" }, { kind: "variable", name: "q", valueType: "string" }] } }
      ],
      { predicate: "search_entered", args: [{ kind: "literal", value: true }] }
    )));
    builder.pushRule(encodeRuleForFxkm(makeRule(
      "l1.rule.context_url_only", "Sorted state detected from context url param",
      [{ atom: { predicate: "context_matches", args: [{ kind: "literal", value: "url" }, { kind: "literal", value: "order=" }] } }],
      { predicate: "view_state", args: [{ kind: "literal", value: "sorted_results" }] }
    )));
    builder.finish(l1Path);
    const store = openFxkmLayeredStore({ l1Path });
    cleanups.push(async () => {
      store.close();
      await rm(dir, { recursive: true, force: true });
    });

    const env = defineEnvironment({
      id: "fallback-keys-env",
      title: "Fallback Keys Env",
      runtime: "neutral",
      attributes: { label: { weight: 3, compare: "text" }, value: { weight: 3, compare: "text" } },
      identity: { idFrom: ["label"] },
      actions: { activate: { description: "Activate", params: z.object({ target: environmentNodeId() }) } },
      guidance: { instructions: "Operate controls." }
    });
    // Neither "url", "value", "searchQuery", nor "targetQuery" appear in DOM text;
    // context.url is a pure address skipped by addText().
    const view: EnvironmentView = {
      settled: true,
      context: { url: "https://example.org/search?q=clean+code&order=desc" },
      nodes: [{ ref: "n1", attributes: { label: "Results heading", value: "clean code" }, actions: ["activate"] }]
    };
    const goal: GoalSpec = {
      kind: "achieve_facts",
      facts: [{ atom: { predicate: "view_state", args: [{ kind: "literal", value: "search_results" }] } }]
    };
    const workingMemory = ingestEnvironmentView({ environment: env, view });
    const emptyKb = compileKnowledgeBase([], env);
    const emptyInf = runStratifiedInference({ kb: emptyKb, workingMemory });
    const bindings = { searchQuery: "clean code", targetQuery: "clean code" };
    const kb = buildTriggeredFallbackKb(
      store,
      env,
      goal,
      { kb: emptyKb, inferenceState: emptyInf, environment: env, workingMemory, goal },
      bindings,
      {}
    );

    expect(kb.rulesById.has("l1.rule.target_active_url")).toBe(true);
    expect(kb.rulesById.has("l1.rule.search_entered")).toBe(true);
    expect(kb.rulesById.has("l1.rule.context_url_only")).toBe(true);

    const inf = runStratifiedInference({ kb, workingMemory, inputBindings: bindings });
    expect(inf.derivedFactsByPredicate.get("target_active")?.length).toBeGreaterThan(0);
    expect(inf.derivedFactsByPredicate.get("search_entered")?.length).toBeGreaterThan(0);
  });
});
