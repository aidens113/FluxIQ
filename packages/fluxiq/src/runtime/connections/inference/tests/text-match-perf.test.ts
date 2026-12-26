import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { FactAtom, FactTerm, KnowledgeFact, KnowledgePack } from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentNode,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { SHARED_BENCHMARK_ENVIRONMENT } from "../../benchmarks/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { compileKnowledgeBase, type CompiledKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  buildUnificationContext,
  resolveMatchesQuery,
  resolveTextContains,
  runStratifiedInference
} from "../index.ts";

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

  it("builds NodeTextIndex and answers first resolveMatchesQuery over 5,429 MDN-like nodes (with URLs, kind, layer, text_tokens) in < 150ms", () => {
    const webDocEnv = defineEnvironment({
      id: "synthetic-web-docs",
      title: "Synthetic Web Docs Environment",
      runtime: "synthetic-web-docs",
      attributes: {
        kind: { weight: 2, compare: "exact" },
        layer: { weight: 1, compare: "exact" },
        role: { weight: 2, compare: "exact" },
        label: { weight: 4, compare: "text" },
        text: { weight: 3, compare: "text" },
        href: { weight: 1, compare: "exact" }
      },
      identity: {
        idFrom: ["kind", "role", "label"],
        sameNodeAt: 0.7,
        ambiguousWithin: 0.1
      },
      actions: {
        activate: {
          description: "Activate a link or control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        },
        read: {
          description: "Read node text.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data"
        }
      },
      guidance: { instructions: "Inspect web documentation nodes.", examples: [] },
      words: { view: "page", node: "element" }
    });

    const kinds = ["link", "text", "heading", "button", "listitem"];
    const longProseBase =
      "The Array object, as with arrays in other programming languages, enables storing a collection of multiple items under a single variable name, and has members for performing common array operations including iteration, transformation, filtering, slicing, concatenation, and reduction across typed and untyped collections in modern ECMAScript engines ";

    const nodes: EnvironmentNode[] = [];
    for (let i = 0; i < 5_429; i += 1) {
      const kind = i === 5_000 ? "dialog" : kinds[i % kinds.length]!;
      const layer = i === 5_000 ? "dialog" : "page";
      let label: string;
      if (i === 1_234) {
        label = "Array.prototype.at()";
      } else if (i === 2_345) {
        label = "Array.prototype.concat()";
      } else if (i === 3_456) {
        label = "Array.prototype.slice()";
      } else {
        label = `Array.prototype.entry${i}()`;
      }

      const href =
        i % 5 === 0
          ? `/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/method_${i}`
          : i % 5 === 1
            ? `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/method_${i}?lang=en#syntax`
            : i % 5 === 2
              ? `http://example.org/wiki/Reference_Section_${i}`
              : i % 5 === 3
                ? `mailto:docs-entry-${i}@example.org`
                : `javascript:void(${i})`;

      const attributes: Record<string, string> = {
        kind,
        layer,
        role: kind === "link" ? "link" : "text",
        label,
        href
      };
      if (i % 10 === 0) {
        attributes.text = `${longProseBase}section ${i} details.`;
      }

      nodes.push({
        ref: `mdn-node-${i}`,
        attributes,
        actions: kind === "link" || kind === "button" ? ["activate"] : ["read"]
      });
    }

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], webDocEnv);
    const workingMemory = ingestEnvironmentView({
      environment: webDocEnv,
      view: { settled: true, context: { location: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array" }, nodes },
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
    expect(workingMemory.nodes.size).toBe(5_429);

    const infState = runStratifiedInference({ kb, workingMemory });
    const ctx = buildUnificationContext(infState, workingMemory);

    // First resolveMatchesQuery builds NodeTextIndex + GroupedBucketIndex (byAttr = true).
    const firstStarted = performance.now();
    const atMatches = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("label"), lit("Array.prototype.at()")] },
      ctx
    );
    const firstElapsedMs = performance.now() - firstStarted;

    const atRefs = atMatches.map((a) =>
      a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
    );
    expect(atRefs).toEqual(["mdn-node-1234"]);
    expect(firstElapsedMs).toBeLessThan(150);

    // Second query reuses the index.
    const secondStarted = performance.now();
    const concatMatches = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("label"), lit("Array.prototype.concat()")] },
      ctx
    );
    const secondElapsedMs = performance.now() - secondStarted;
    expect(
      concatMatches.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-2345"]);
    expect(secondElapsedMs).toBeLessThan(50);

    // 2-arg matches_query (no attr arg) also completes fast and finds exact node without scanning URLs.
    const twoArgStarted = performance.now();
    const sliceMatches = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("Array.prototype.slice()")] },
      ctx
    );
    const twoArgElapsedMs = performance.now() - twoArgStarted;
    expect(
      sliceMatches.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-3456"]);
    expect(twoArgElapsedMs).toBeLessThan(150);

    // Structural single-word attributes (kind, layer) remain queryable.
    const dialogKind = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("kind"), lit("dialog")] },
      ctx
    );
    expect(
      dialogKind.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-5000"]);

    const dialogLayer = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("layer"), lit("dialog")] },
      ctx
    );
    expect(
      dialogLayer.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-5000"]);

    // Pure URLs are skipped by default 2-arg matches_query, but remain queryable with explicit attrFilter.
    const urlDefault = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("method_4200")] },
      ctx
    );
    expect(urlDefault).toHaveLength(0);

    const urlExplicit = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("href"), lit("method_4200")] },
      ctx
    );
    expect(
      urlExplicit.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-4200"]);

    const urlTextContains = resolveTextContains(
      { predicate: "text_contains", args: [v("n", "nodeId"), lit("href"), lit("method_4200")] },
      ctx
    );
    expect(
      urlTextContains.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? workingMemory.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-4200"]);

    // Ungrounded fallback (no groundText / no text_tokens) over 5,429 nodes with URLs, kind, layer, and long prose
    // must also skip URLs, fast-path kind/layer, cap prose fallback at 240 chars, and answer quickly.
    const ungroundedWm = ingestEnvironmentView({
      environment: webDocEnv,
      view: { settled: true, context: { location: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array" }, nodes },
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const ungroundedInf = runStratifiedInference({ kb, workingMemory: ungroundedWm });
    const ungroundedCtx = buildUnificationContext(ungroundedInf, ungroundedWm);
    const ungroundedStarted = performance.now();
    const ungroundedMatches = resolveMatchesQuery(
      { predicate: "matches_query", args: [v("n", "nodeId"), lit("label"), lit("Array.prototype.at()")] },
      ungroundedCtx
    );
    const ungroundedElapsedMs = performance.now() - ungroundedStarted;
    expect(
      ungroundedMatches.map((a) =>
        a.atom.args[0]?.kind === "nodeId" ? ungroundedWm.resolveRef(a.atom.args[0].nodeId) : undefined
      )
    ).toEqual(["mdn-node-1234"]);
    expect(ungroundedElapsedMs).toBeLessThan(350);
  });
});
