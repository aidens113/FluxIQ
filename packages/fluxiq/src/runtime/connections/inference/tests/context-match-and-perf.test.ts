import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactTerm,
  KnowledgeFact,
  KnowledgePack
} from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildUnificationContext,
  evaluateConditionClauses,
  getOrCreateFactIndex,
  normalizeContextText,
  runStratifiedInference,
  unifyAtom
} from "../index.ts";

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

function clause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function makePack(
  id: string,
  rules: readonly ConnectionRule[],
  facts: readonly KnowledgeFact[] = []
): KnowledgePack {
  const base = {
    schemaVersion: "1.0.0" as const,
    id,
    name: id,
    version: "1.0.0",
    layer: "l2_environment" as const,
    environmentId: SHARED_BENCHMARK_ENVIRONMENT.id,
    facts: [...facts],
    lexicon: [],
    rules: [...rules]
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}

function ingestView(
  view: EnvironmentView,
  extraRules: readonly ConnectionRule[] = [],
  extraFacts: readonly KnowledgeFact[] = []
) {
  const packs =
    extraRules.length > 0 || extraFacts.length > 0
      ? [FLUXIQ_GLOBAL_MODEL_V0, makePack("test.context_perf", extraRules, extraFacts)]
      : [FLUXIQ_GLOBAL_MODEL_V0];
  const kb = compileKnowledgeBase(packs, SHARED_BENCHMARK_ENVIRONMENT);
  const workingMemory = ingestEnvironmentView({
    environment: SHARED_BENCHMARK_ENVIRONMENT,
    view,
    lexicon: kb.lexicon,
    groundText: (input) =>
      groundAttributeText({
        nodeId: input.nodeId,
        attribute: input.attribute,
        text: input.text,
        lexicon: input.lexicon ?? kb.lexicon,
        stepIndex: input.stepIndex,
        observedAtMs: input.observedAtMs
      }),
    viewSequence: 0,
    observedAtMs: 1_000
  });
  return { kb, workingMemory };
}

describe("context_matches builtin, separator normalization, and hash-join perf", () => {
  it("normalizes separators and matches context values on word boundaries", () => {
    expect(normalizeContextText("Section_One/two-three+four%20five")).toBe(
      "section one two three four five"
    );

    const view: EnvironmentView = {
      settled: true,
      context: {
        location: "app://catalog/section/show_items?query=clean%20code&sort=newest-first",
        heading: "Show Items — Newest"
      },
      nodes: [
        {
          ref: "item-1",
          attributes: { role: "row", label: "alpha_beta-gamma item" }
        }
      ]
    };

    const { kb, workingMemory } = ingestView(view);
    const state = runStratifiedInference({ kb, workingMemory });
    const ctx = buildUnificationContext(state, workingMemory);

    const showMatch = unifyAtom(atom("context_matches", lit("location"), lit("show")), ctx);
    expect(showMatch).toHaveLength(1);
    expect(showMatch[0]?.truth).toBe("true");

    const queryMatch = unifyAtom(atom("context_matches", lit("location"), lit("clean code")), ctx);
    expect(queryMatch).toHaveLength(1);
    expect(queryMatch[0]?.truth).toBe("true");

    const partialWordEval = evaluateConditionClauses(
      [clause(atom("context_matches", lit("location"), lit("item")))],
      ctx
    );
    expect(partialWordEval.truth).toBe("false");
    expect(unifyAtom(atom("context_matches", lit("location"), lit("item")), ctx, {}, "false")).toHaveLength(1);

    const missingKey = unifyAtom(atom("context_matches", lit("absent"), lit("show")), ctx);
    expect(missingKey).toHaveLength(0);

    const varKeyMatches = unifyAtom(atom("context_matches", v("k", "string"), lit("newest")), ctx);
    const trueKeys = varKeyMatches
      .filter((m) => m.truth === "true")
      .map((m) => (m.bindings.k?.kind === "literal" ? m.bindings.k.value : undefined));
    expect(trueKeys).toEqual(["heading", "location"]);

    const sepQuery = evaluateConditionClauses(
      [clause(atom("matches_query", v("n", "nodeId"), lit("label"), lit("alpha_beta gamma")))],
      ctx
    );
    expect(sepQuery.matches.length).toBeGreaterThanOrEqual(1);
  });

  it("derives multi-literal joins over 450+ nodes quickly without quadratic blowup", () => {
    const rows: EnvironmentNode[] = [];
    for (let i = 0; i < 150; i += 1) {
      rows.push({
        ref: `row-${i}`,
        attributes: { role: "record_row", label: `Record ${i}` },
        children: [
          {
            ref: `row-${i}-title`,
            attributes: { role: "title", label: `Entry ${i}` }
          },
          {
            ref: `row-${i}-action`,
            attributes: { role: "control", label: i === 75 ? "Open Target" : `Inspect ${i}` },
            actions: ["activate"]
          }
        ]
      });
    }

    const joinRule: ConnectionRule = {
      kind: "fact",
      id: "test.row_action_join",
      name: "test.row_action_join",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 5,
        distinctContextCount: 2,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 4,
        recencyMs: 1_000,
        linguisticMatchStrength: 1,
        supportIds: ["perf-test"],
        logicalCounterexampleIds: [],
        source: "perf-test"
      },
      stratum: 0,
      when: [
        clause(atom("node_attr", v("row", "nodeId"), lit("role"), lit("record_row"))),
        clause(atom("child_of", v("ctrl", "nodeId"), v("row", "nodeId"))),
        clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("control"))),
        clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
      ],
      assert: atom("activatable_row_control", v("row", "nodeId"), v("ctrl", "nodeId")),
      assertTruth: "true",
      enabled: true
    };

    const view: EnvironmentView = {
      settled: true,
      context: { location: "app://records/list" },
      nodes: rows
    };

    const { kb, workingMemory } = ingestView(view, [joinRule]);
    const started = performance.now();
    const state = runStratifiedInference({ kb, workingMemory });
    const elapsedMs = performance.now() - started;

    const derived = state.derivedFacts.filter(
      (f) => f.predicate === "activatable_row_control" && f.truth === "true"
    );
    expect(derived).toHaveLength(150);
    expect(elapsedMs).toBeLessThan(2_500);
  });

  it("matches nodes via symmetric KB equivalent_to synonym facts in matches_query", () => {
    const equivFacts: KnowledgeFact[] = [
      {
        id: "test.equiv.newest_recent",
        predicate: "equivalent_to",
        args: [lit("newest"), lit("recent")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      },
      {
        id: "test.equiv.downloads_installs",
        predicate: "equivalent_to",
        args: [lit("downloads"), lit("installs")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      },
      {
        id: "test.equiv.false_pair",
        predicate: "equivalent_to",
        args: [lit("alpha"), lit("omega")],
        truth: "false",
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ];

    const view: EnvironmentView = {
      settled: true,
      context: { location: "app://catalog" },
      nodes: [
        {
          ref: "nav-recent",
          attributes: { role: "control", label: "Recent Stories" }
        },
        {
          ref: "nav-newest",
          attributes: { role: "control", label: "Newest Entries" }
        },
        {
          ref: "sort-install",
          attributes: { role: "option", label: "Total Install Count" }
        },
        {
          ref: "node-omega",
          attributes: { role: "control", label: "Omega" }
        }
      ]
    };

    const { kb, workingMemory } = ingestView(view, [], equivFacts);
    const state = runStratifiedInference({ kb, workingMemory });
    const ctx = buildUnificationContext(state, workingMemory);

    const matchedRefs = (matches: readonly { readonly bindings: Readonly<Record<string, FactTerm>> }[]): string[] =>
      matches
        .map((m) => {
          const id = m.bindings.n?.kind === "nodeId" ? m.bindings.n.nodeId : undefined;
          return id !== undefined ? workingMemory.resolveRef(id) : undefined;
        })
        .filter((ref): ref is string => ref !== undefined)
        .sort();

    // Forward synonym: query "newest" matches node with "Recent" AND node with "Newest".
    const newestMatches = unifyAtom(
      atom("matches_query", v("n", "nodeId"), lit("label"), lit("newest")),
      ctx
    );
    expect(matchedRefs(newestMatches)).toEqual(["nav-newest", "nav-recent"]);

    // Reverse synonym: query "recent" matches node with "Newest" AND node with "Recent".
    const recentMatches = unifyAtom(
      atom("matches_query", v("n", "nodeId"), lit("label"), lit("recent")),
      ctx
    );
    expect(matchedRefs(recentMatches)).toEqual(["nav-newest", "nav-recent"]);

    // Lemmatized synonym: query "downloads" matches node with singular "Install".
    const downloadMatches = unifyAtom(
      atom("matches_query", v("n", "nodeId"), lit("label"), lit("downloads")),
      ctx
    );
    expect(matchedRefs(downloadMatches)).toEqual(["sort-install"]);

    // Refuted (truth: "false") equivalent_to fact must not match.
    const refutedMatches = unifyAtom(
      atom("matches_query", v("n", "nodeId"), lit("label"), lit("alpha")),
      ctx
    );
    expect(refutedMatches).toHaveLength(0);
  });

  it("completes 2,000-node ingest + infer + decide in under 500ms while reusing per-context FactIndex", () => {
    const rows: EnvironmentNode[] = [];
    for (let i = 0; i < 500; i += 1) {
      rows.push({
        ref: `row-${i}`,
        attributes: { role: "container", label: "Topic block" },
        children: [
          {
            ref: `row-${i}-tag`,
            attributes: { role: "text", label: "Reference note" }
          },
          {
            ref: `row-${i}-summary`,
            attributes: { role: "text", label: "Documentation paragraph" }
          },
          {
            ref: `row-${i}-action`,
            attributes: {
              role: "control",
              label: i === 499 ? "Open Special Target" : "Related topic"
            },
            actions: ["activate"]
          }
        ]
      });
    }

    const extraRules: ConnectionRule[] = [];
    for (let r = 0; r < 60; r += 1) {
      extraRules.push({
        kind: "transition",
        id: `test.perf.rule-${r}`,
        name: `Perf rule ${r}`,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: {
          supportCount: 5,
          distinctContextCount: 2,
          logicalCounterexampleCount: 0,
          environmentFaultCount: 0,
          specificity: 3,
          recencyMs: 1_000,
          linguisticMatchStrength: 1,
          supportIds: ["perf-2k"],
          logicalCounterexampleIds: [],
          source: "perf-2k"
        },
        when: [
          clause(atom("active_goal_kind", lit("achieve_facts"))),
          clause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit(`unused_role_${r}`))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        do: { action: "activate", target: v("ctrl", "nodeId") },
        expect: [],
        safety: "read_only",
        enabled: true
      });
    }
    extraRules.push({
      kind: "transition",
      id: "test.perf.open-target",
      name: "Open target matching query",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 5,
        distinctContextCount: 2,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 4,
        recencyMs: 1_000,
        linguisticMatchStrength: 1,
        supportIds: ["perf-2k"],
        logicalCounterexampleIds: [],
        source: "perf-2k"
      },
      when: [
        clause(atom("active_goal_kind", lit("achieve_facts"))),
        clause(atom("input_binding", lit("targetQuery"), v("query", "string"))),
        clause(atom("matches_query", v("ctrl", "nodeId"), lit("label"), v("query", "string"))),
        clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
      ],
      do: { action: "activate", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    });

    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, makePack("test.perf_2k", extraRules)],
      SHARED_BENCHMARK_ENVIRONMENT
    );
    const view: EnvironmentView = {
      settled: true,
      context: { location: "app://catalog/dense" },
      nodes: rows
    };

    const started = performance.now();
    const workingMemory = ingestEnvironmentView({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      view,
      lexicon: kb.lexicon,
      groundText: (input) =>
        groundAttributeText({
          nodeId: input.nodeId,
          attribute: input.attribute,
          text: input.text,
          lexicon: input.lexicon ?? kb.lexicon,
          stepIndex: input.stepIndex,
          observedAtMs: input.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const inferenceState = runStratifiedInference({
      kb,
      workingMemory,
      inputBindings: { targetQuery: "open special target" }
    });
    const decision = decideNextSymbolicStep({
      kb,
      workingMemory,
      inferenceState,
      goal: {
        id: "open-target-2k",
        kind: "achieve_facts",
        facts: [clause(atom("view_state", lit("target_opened")))],
        inputBindings: { targetQuery: "open special target" }
      },
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      nowMs: 1_000
    });
    const elapsedMs = performance.now() - started;

    expect(workingMemory.nodes.size).toBe(2_000);
    expect(decision.status).toBe("act");
    expect(workingMemory.resolveRef(decision.action!.targetNodeId!)).toBe("row-499-action");
    expect(elapsedMs).toBeLessThan(500);

    // Verify WeakMap caching in getOrCreateFactIndex when context.factIndex is omitted.
    const { factIndex: _omitted, ...unindexedCtx } = buildUnificationContext(
      inferenceState,
      workingMemory
    );
    const firstIndex = getOrCreateFactIndex(unindexedCtx);
    const secondIndex = getOrCreateFactIndex(unindexedCtx);
    expect(secondIndex).toBe(firstIndex);
  });

  it("caches binding-invariant inference across different inputBindings on a 1,500-node view in < 80ms with identical derived facts", () => {
    const rows: EnvironmentNode[] = [];
    for (let i = 0; i < 500; i += 1) {
      rows.push({
        ref: `row-${i}`,
        attributes: { role: "record_row", label: `Record ${i}` },
        children: [
          {
            ref: `row-${i}-meta`,
            attributes: { role: "text", label: `2026-01-${String((i % 28) + 1).padStart(2, "0")} • ${(i + 1) * 10} pts` }
          },
          {
            ref: `row-${i}-action`,
            attributes: {
              role: "control",
              label:
                i === 100
                  ? "Open Alpha Target"
                  : i === 450
                    ? "Open Beta Target"
                    : `Inspect ${i}`
            },
            actions: ["activate"]
          }
        ]
      });
    }

    const baseProv = {
      supportCount: 5,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 4,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["binding-cache-test"],
      logicalCounterexampleIds: [],
      source: "binding-cache-test"
    };

    const extraRules: ConnectionRule[] = [
      {
        kind: "fact",
        id: "test.inv.row-control",
        name: "Binding-invariant row control join",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProv,
        stratum: 0,
        when: [
          clause(atom("node_attr", v("row", "nodeId"), lit("role"), lit("record_row"))),
          clause(atom("child_of", v("ctrl", "nodeId"), v("row", "nodeId"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        assert: atom("row_control", v("row", "nodeId"), v("ctrl", "nodeId")),
        assertTruth: "true",
        enabled: true
      },
      {
        kind: "fact",
        id: "test.dep.query-hit",
        name: "Binding-dependent query hit",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProv,
        stratum: 0,
        when: [
          clause(atom("input_binding", lit("targetQuery"), v("query", "string"))),
          clause(atom("matches_query", v("ctrl", "nodeId"), lit("label"), v("query", "string"))),
          clause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        assert: atom("query_hit", v("ctrl", "nodeId")),
        assertTruth: "true",
        enabled: true
      },
      {
        kind: "fact",
        id: "test.dep.matched-row-control",
        name: "Transitive binding-dependent join over invariant predicate",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: baseProv,
        stratum: 1,
        when: [
          clause(atom("row_control", v("row", "nodeId"), v("ctrl", "nodeId"))),
          clause(atom("query_hit", v("ctrl", "nodeId")))
        ],
        assert: atom("matched_row_control", v("row", "nodeId"), v("ctrl", "nodeId")),
        assertTruth: "true",
        enabled: true
      }
    ];

    const view: EnvironmentView = {
      settled: true,
      context: { location: "app://catalog/binding-cache" },
      nodes: rows
    };

    const { kb, workingMemory } = ingestView(view, extraRules);
    expect(workingMemory.nodes.size).toBe(1_500);

    const firstState = runStratifiedInference({
      kb,
      workingMemory,
      inputBindings: { targetQuery: "open alpha target" }
    });

    const secondStarted = performance.now();
    const secondState = runStratifiedInference({
      kb,
      workingMemory,
      inputBindings: { targetQuery: "open beta target" }
    });
    const secondElapsedMs = performance.now() - secondStarted;

    expect(secondElapsedMs).toBeLessThan(80);

    const firstInvFacts = firstState.derivedFacts.filter(
      (fact) => fact.predicate !== "query_hit" && fact.predicate !== "matched_row_control"
    );
    const secondInvFacts = secondState.derivedFacts.filter(
      (fact) => fact.predicate !== "query_hit" && fact.predicate !== "matched_row_control"
    );
    expect(firstInvFacts.length).toBeGreaterThanOrEqual(500);
    expect(secondInvFacts).toEqual(firstInvFacts);

    const firstMatched = firstState.derivedFactsByPredicate.get("matched_row_control") ?? [];
    const secondMatched = secondState.derivedFactsByPredicate.get("matched_row_control") ?? [];
    expect(firstMatched).toHaveLength(1);
    expect(secondMatched).toHaveLength(1);
    expect(
      workingMemory.resolveRef(
        firstMatched[0]!.args[1]?.kind === "nodeId" ? firstMatched[0]!.args[1].nodeId : ""
      )
    ).toBe("row-100-action");
    expect(
      workingMemory.resolveRef(
        secondMatched[0]!.args[1]?.kind === "nodeId" ? secondMatched[0]!.args[1].nodeId : ""
      )
    ).toBe("row-450-action");

    // Verify full equivalence against a fresh uncached WorkingMemoryState with the same bindings.
    const freshWorkingMemory = ingestEnvironmentView({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      view,
      lexicon: kb.lexicon,
      groundText: (input) =>
        groundAttributeText({
          nodeId: input.nodeId,
          attribute: input.attribute,
          text: input.text,
          lexicon: input.lexicon ?? kb.lexicon,
          stepIndex: input.stepIndex,
          observedAtMs: input.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const freshBetaState = runStratifiedInference({
      kb,
      workingMemory: freshWorkingMemory,
      inputBindings: { targetQuery: "open beta target" }
    });
    expect(secondState.derivedFacts).toEqual(freshBetaState.derivedFacts);
    expect(secondState.derivationSteps).toEqual(freshBetaState.derivationSteps);

    // Re-running with the first bindings returns bit-for-bit identical derived facts and steps.
    const repeatStarted = performance.now();
    const repeatFirstState = runStratifiedInference({
      kb,
      workingMemory,
      inputBindings: { targetQuery: "open alpha target" }
    });
    const repeatElapsedMs = performance.now() - repeatStarted;
    expect(repeatElapsedMs).toBeLessThan(80);
    expect(repeatFirstState.derivedFacts).toEqual(firstState.derivedFacts);
    expect(repeatFirstState.derivationSteps).toEqual(firstState.derivationSteps);
  });

  it("matches canonical sort and option labels while preserving strict directionality safety", () => {
    const options: readonly (readonly [string, string])[] = [
      ["opt-lowest-price", "Lowest price"],
      ["opt-highest-price", "Highest price"],
      ["opt-price-l2h", "Price (low to high)"],
      ["opt-price-h2l", "Price: high to low"],
      ["opt-price-only", "Price"],
      ["opt-popularity", "Popularity"],
      ["opt-most-popular", "Most Popular"],
      ["opt-least-popular", "Least Popular"],
      ["opt-unpopular", "Most Unpopular"],
      ["opt-expensive", "Expensive"],
      ["opt-least-expensive", "Least Expensive"],
      ["opt-cheap", "Cheap"],
      ["opt-new", "New"],
      ["opt-old", "Old"],
      ["opt-recent", "Recent"],
      ["opt-asc", "Ascending"],
      ["opt-desc", "Descending"],
      ["opt-title-az", "Title (A-Z)"],
      ["opt-title-za", "Title: Z-A"],
      ["opt-title-z-to-a", "Title: Z to A"],
      ["opt-newest-date", "Newest date"],
      ["opt-date-only", "Date"],
      ["opt-order-by-date", "Order by date"],
      ["opt-recent-orders", "Recent orders"]
    ];
    const view: EnvironmentView = {
      settled: true,
      context: { location: "app://catalog/sort" },
      nodes: options.map(([ref, label]) => ({
        ref,
        attributes: { role: "option", label },
        actions: ["activate"]
      }))
    };

    const { kb, workingMemory } = ingestView(view);
    const state = runStratifiedInference({ kb, workingMemory });
    const ctx = buildUnificationContext(state, workingMemory);

    const refsFor = (query: string): string[] =>
      unifyAtom(atom("matches_query", v("n", "nodeId"), lit("label"), lit(query)), ctx)
        .map((m) => {
          const id = m.bindings.n?.kind === "nodeId" ? m.bindings.n.nodeId : undefined;
          return id !== undefined ? workingMemory.resolveRef(id) : undefined;
        })
        .filter((ref): ref is string => ref !== undefined)
        .sort();

    // Exact match and directionality for Low-to-High vs High-to-Low
    const exactLowToHigh = unifyAtom(atom("matches_query", v("n", "nodeId"), lit("label"), lit("Price: Low to High")), ctx);
    expect(exactLowToHigh).toHaveLength(1);
    expect(exactLowToHigh[0]?.matchStrengths).toEqual([1]);
    expect(refsFor("Price: Low to High")).toEqual(["opt-price-l2h"]);
    expect(refsFor("Price: low to high")).not.toContain("opt-price-h2l");
    expect(refsFor("Price: low to high")).not.toContain("opt-highest-price");
    expect(refsFor("Price: low to high")).not.toContain("opt-lowest-price");

    // Filler-word stripping + superlative stem equivalence (multi-word >= 2 content tokens)
    const lowestFirstMatches = unifyAtom(atom("matches_query", v("n", "nodeId"), lit("label"), lit("Price: lowest first")), ctx);
    expect(lowestFirstMatches.every((m) => m.matchStrengths[0] === 0.9)).toBe(true);
    expect(refsFor("Price: lowest first")).toEqual(["opt-lowest-price", "opt-price-l2h"]);
    expect(refsFor("Prices: lowest first")).toEqual(["opt-lowest-price", "opt-price-l2h"]);
    expect(refsFor("Price: lowest first")).not.toContain("opt-highest-price");
    expect(refsFor("Price: lowest first")).not.toContain("opt-price-h2l");
    expect(refsFor("Price: lowest first")).not.toContain("opt-price-only");
    expect(refsFor("Price: highest first")).toEqual(["opt-highest-price", "opt-price-h2l"]);
    expect(refsFor("Price: highest first")).not.toContain("opt-lowest-price");
    expect(refsFor("Price: highest first")).not.toContain("opt-price-l2h");
    expect(refsFor("order by date newest")).toEqual(["opt-newest-date"]);

    // Morphological equivalence & most/least polarity safety
    expect(refsFor("Most Popular")).toEqual(["opt-most-popular"]);
    expect(refsFor("Most Popularity")).toEqual(["opt-most-popular"]);
    expect(refsFor("Least Popular")).toEqual(["opt-least-popular"]);
    expect(refsFor("Popularity")).toEqual(["opt-popularity"]);
    expect(refsFor("Most Expensive")).toEqual(["opt-expensive"]);
    expect(refsFor("Cheapest")).toEqual(["opt-cheap"]);
    expect(refsFor("Newest")).toEqual(["opt-newest-date"]);
    expect(refsFor("Oldest")).toEqual(["opt-old"]);
    expect(refsFor("Recently")).toEqual(["opt-recent", "opt-recent-orders"]);
    expect(refsFor("Asc")).toEqual(["opt-asc"]);
    expect(refsFor("Desc")).toEqual(["opt-desc"]);

    // Standalone "Most Popular" against a view that only has "Popularity" / "Least Popular" / "Most Unpopular"
    const popularityOnlyView = ingestView({
      settled: true,
      context: { location: "app://catalog/sort" },
      nodes: [
        { ref: "pop", attributes: { role: "option", label: "Popularity" }, actions: ["activate"] },
        { ref: "least", attributes: { role: "option", label: "Least Popular" }, actions: ["activate"] },
        { ref: "unpop", attributes: { role: "option", label: "Most Unpopular" }, actions: ["activate"] }
      ]
    });
    const popCtx = buildUnificationContext(
      runStratifiedInference({ kb: popularityOnlyView.kb, workingMemory: popularityOnlyView.workingMemory }),
      popularityOnlyView.workingMemory
    );
    const popRefs = (query: string) =>
      unifyAtom(atom("matches_query", v("n", "nodeId"), lit("label"), lit(query)), popCtx)
        .map((m) => (m.bindings.n?.kind === "nodeId" ? popularityOnlyView.workingMemory.resolveRef(m.bindings.n.nodeId) : undefined))
        .filter((ref): ref is string => ref !== undefined)
        .sort();
    expect(popRefs("Most Popular")).toEqual(["pop"]);
    expect(popRefs("Most Popularity")).toEqual(["pop"]);
    expect(popRefs("Least Popular")).toEqual(["least"]);

    // Popularity vs Most Popular / Least Popular when only Most Popular & Least Popular exist
    const mostOnlyView = ingestView({
      settled: true,
      context: { location: "app://catalog/sort" },
      nodes: [
        { ref: "most", attributes: { role: "option", label: "Most Popular" }, actions: ["activate"] },
        { ref: "least", attributes: { role: "option", label: "Least Popular" }, actions: ["activate"] }
      ]
    });
    const mostCtx = buildUnificationContext(
      runStratifiedInference({ kb: mostOnlyView.kb, workingMemory: mostOnlyView.workingMemory }),
      mostOnlyView.workingMemory
    );
    const mostRefs = (query: string) =>
      unifyAtom(atom("matches_query", v("n", "nodeId"), lit("label"), lit(query)), mostCtx)
        .map((m) => (m.bindings.n?.kind === "nodeId" ? mostOnlyView.workingMemory.resolveRef(m.bindings.n.nodeId) : undefined))
        .filter((ref): ref is string => ref !== undefined)
        .sort();
    expect(mostRefs("Popularity")).toEqual(["most"]);

    // Morphological fallback for Newest -> New when no exact "Newest" token exists
    const newOnlyView = ingestView({
      settled: true,
      context: { location: "app://catalog/sort" },
      nodes: [{ ref: "new", attributes: { role: "option", label: "New" }, actions: ["activate"] }]
    });
    const newCtx = buildUnificationContext(
      runStratifiedInference({ kb: newOnlyView.kb, workingMemory: newOnlyView.workingMemory }),
      newOnlyView.workingMemory
    );
    const newHits = unifyAtom(atom("matches_query", v("n", "nodeId"), lit("label"), lit("Newest")), newCtx);
    expect(newHits).toHaveLength(1);
    expect(newHits[0]?.matchStrengths).toEqual([0.9]);

    // A-Z / AZ vs Z-A / Z to A directionality
    expect(refsFor("Title: AZ")).toEqual(["opt-title-az"]);
    expect(refsFor("Title: A-Z")).toEqual(["opt-title-az"]);
    expect(refsFor("Title: A to Z")).toEqual(["opt-title-az"]);
    expect(refsFor("Title: A-Z")).not.toContain("opt-title-za");
    expect(refsFor("Title: A-Z")).not.toContain("opt-title-z-to-a");
    expect(refsFor("Title: AZ")).not.toContain("opt-title-za");
    expect(refsFor("Title: Z-A")).toEqual(["opt-title-z-to-a", "opt-title-za"]);

    // Filler stripping must NOT fire when < 2 content tokens remain, and plural "orders" is not filler
    expect(refsFor("order by date")).toEqual(["opt-order-by-date"]);
    expect(refsFor("order by date")).not.toContain("opt-date-only");
    expect(refsFor("Recent orders")).toEqual(["opt-recent-orders"]);
    expect(refsFor("Recent orders")).not.toContain("opt-recent");
  });
});
