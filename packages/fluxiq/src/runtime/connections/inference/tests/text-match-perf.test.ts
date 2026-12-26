import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { FactAtom, FactTerm, KnowledgeFact, KnowledgePack } from "@fluxiq/contracts/connections";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase, type CompiledKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { buildUnificationContext, resolveMatchesQuery, runStratifiedInference } from "../index.ts";

function lit(value: string): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function makeFactPack(id: string, facts: readonly KnowledgeFact[]): KnowledgePack {
  const base = {
    schemaVersion: "1.0.0" as const,
    id,
    name: id,
    version: "1.0.0",
    layer: "l2_environment" as const,
    environmentId: SHARED_BENCHMARK_ENVIRONMENT.id,
    facts: [...facts],
    lexicon: [],
    rules: []
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}

describe("resolveMatchesQuery inverted index, subtype memo, and O(1) bound lookup", () => {
  it("produces identical results for bound and unbound nodeId over 2,200 nodes while calling kb.isSubtypeOf at most once per unique (term, queryToken) pair", () => {
    const taxonomyFacts: KnowledgeFact[] = [
      {
        id: "test.isa.telemetry_metric",
        predicate: "is_a",
        args: [lit("telemetry"), lit("diagnostic")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      },
      {
        id: "test.equiv.recent_newest",
        predicate: "equivalent_to",
        args: [lit("recent"), lit("newest")],
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ];

    const vocab = [
      "Array prototype method reference",
      "Documentation guide overview",
      "Browser compatibility table",
      "Interactive example snippet",
      "Standard specification section",
      "Related interface member"
    ];
    const nodes: EnvironmentNode[] = [];
    for (let i = 0; i < 2_200; i += 1) {
      let label = vocab[i % vocab.length]!;
      let role = "text";
      if (i === 42 || i === 1_337) {
        label = "Recent Telemetry Summary";
        role = "control";
      } else if (i === 999) {
        label = "Newest Diagnostic Report";
        role = "control";
      } else if (i === 2_100) {
        label = "Telemetry Details Only";
        role = "control";
      }
      nodes.push({
        ref: `node-${i}`,
        attributes: { role, label },
        ...(role === "control" ? { actions: ["activate"] } : {})
      });
    }

    const baseKb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, makeFactPack("test.text_match_perf", taxonomyFacts)],
      SHARED_BENCHMARK_ENVIRONMENT
    );
    const subtypeCalls = new Map<string, number>();
    const trackedKb: CompiledKnowledgeBase = {
      ...baseKb,
      isSubtypeOf(child: string, ancestor: string): boolean {
        const key = `${child}\u0000${ancestor}`;
        subtypeCalls.set(key, (subtypeCalls.get(key) ?? 0) + 1);
        return baseKb.isSubtypeOf(child, ancestor);
      }
    };

    const view: EnvironmentView = {
      settled: true,
      context: { location: "app://docs/reference" },
      nodes
    };
    const workingMemory = ingestEnvironmentView({
      environment: SHARED_BENCHMARK_ENVIRONMENT,
      view,
      lexicon: trackedKb.lexicon,
      groundText: (input) =>
        groundAttributeText({
          nodeId: input.nodeId,
          attribute: input.attribute,
          text: input.text,
          lexicon: input.lexicon ?? trackedKb.lexicon,
          stepIndex: input.stepIndex,
          observedAtMs: input.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 1_000
    });
    expect(workingMemory.nodes.size).toBe(2_200);

    const infState = runStratifiedInference({ kb: trackedKb, workingMemory });
    const ctx = buildUnificationContext(infState, workingMemory);

    // 1. 3-arg matches_query with bound attr ("label") — combines equivalent_to ("newest" <-> "recent")
    //    and is_a ("telemetry" is_a "diagnostic").
    const query3AtomUnbound: FactAtom = {
      predicate: "matches_query",
      args: [v("n", "nodeId"), lit("label"), lit("newest diagnostic")]
    };
    const unbound3 = resolveMatchesQuery(query3AtomUnbound, ctx);
    const matchedRefs3 = unbound3
      .map((a) => (a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined))
      .sort();
    expect(matchedRefs3).toEqual(["node-1337", "node-42", "node-999"]);

    // Verify per-node bound lookups over ALL 2,200 nodes match unbound results identically & in O(1).
    const boundStarted = performance.now();
    const collectedBound3 = [];
    for (const nodeId of [...workingMemory.nodes.keys()].sort()) {
      const boundAtom: FactAtom = {
        predicate: "matches_query",
        args: [{ kind: "nodeId", nodeId }, lit("label"), lit("newest diagnostic")]
      };
      collectedBound3.push(...resolveMatchesQuery(boundAtom, ctx));
    }
    const boundElapsedMs = performance.now() - boundStarted;
    expect(collectedBound3).toEqual(unbound3);
    expect(boundElapsedMs).toBeLessThan(100);

    // 2. 2-arg matches_query (no attr arg) — unbound vs bound across all nodes.
    const query2AtomUnbound: FactAtom = {
      predicate: "matches_query",
      args: [v("n", "nodeId"), lit("diagnostic")]
    };
    const unbound2 = resolveMatchesQuery(query2AtomUnbound, ctx);
    const matchedRefs2 = unbound2
      .map((a) => (a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined))
      .sort();
    expect(matchedRefs2).toEqual(["node-1337", "node-2100", "node-42", "node-999"]);

    const collectedBound2 = [];
    for (const nodeId of [...workingMemory.nodes.keys()].sort()) {
      const boundAtom: FactAtom = {
        predicate: "matches_query",
        args: [{ kind: "nodeId", nodeId }, lit("diagnostic")]
      };
      collectedBound2.push(...resolveMatchesQuery(boundAtom, ctx));
    }
    expect(collectedBound2).toEqual(unbound2);

    // 3. 3-arg matches_query with unbound attr variable — unbound vs bound nodeId.
    const query3VarAttrUnbound: FactAtom = {
      predicate: "matches_query",
      args: [v("n", "nodeId"), v("attr", "string"), lit("newest diagnostic")]
    };
    const unbound3VarAttr = resolveMatchesQuery(query3VarAttrUnbound, ctx);
    const collectedBound3VarAttr = [];
    for (const nodeId of [...workingMemory.nodes.keys()].sort()) {
      const boundAtom: FactAtom = {
        predicate: "matches_query",
        args: [{ kind: "nodeId", nodeId }, v("attr", "string"), lit("newest diagnostic")]
      };
      collectedBound3VarAttr.push(...resolveMatchesQuery(boundAtom, ctx));
    }
    expect(collectedBound3VarAttr).toEqual(unbound3VarAttr);

    // 4. Shallow-cloned WorkingMemoryState (as done by default-host cache reuse) must reuse
    //    both the NodeTextIndex and matchesQueryCache without extra isSubtypeOf calls.
    const callsBeforeClone = subtypeCalls.size;
    const clonedWm = { ...workingMemory, stepIndex: 5, observedAtMs: 5_000, snapshotId: "snap_5" };
    const clonedCtx = buildUnificationContext(infState, clonedWm);
    expect(resolveMatchesQuery(query3AtomUnbound, clonedCtx)).toEqual(unbound3);
    expect(subtypeCalls.size).toBe(callsBeforeClone);

    // 5. Every unique (child, ancestor) pair must have invoked kb.isSubtypeOf at most once.
    expect(subtypeCalls.size).toBeGreaterThan(0);
    for (const [pair, count] of subtypeCalls.entries()) {
      expect(count, `isSubtypeOf called ${count} times for pair ${pair}`).toBe(1);
    }
  });
});
