import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type { ContrastiveRunnerUp, ExtractDataGoalSpec, KnowledgePackDigestInput } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  MAX_SAME_VIEW_LIST_READS, SCORE_FORMULA_VERSION, alignBatchSchema, buildBatchReadKey,
  computeViewReadProgress, extractAndShapeRecords, filterAndRankSymbolicCandidates,
  resolveRecordFieldValue, scoreCandidateDataCollection, type ScoredCandidate
} from "../../planner/index.ts";
import {
  CausalVariableTracker, computeStableStateSignature, contextVariableKey,
  ingestEnvironmentView, nodeAttrVariableKey, nodePresenceVariableKey
} from "../../working-memory/index.ts";

function makeWave25Env() {
  return defineEnvironment({
    id: "wave25-neutral-env",
    title: "Wave 25 Neutral Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      status: { state: true },
      clockText: { state: true },
      rowCount: { state: true }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      read: { description: "Inspect a single shown node.", params: z.object({ target: environmentNodeId() }), returns: "data", offeredOn: "shown", explorable: true },
      read_list: { description: "Read structured rows from a collection container.", params: z.object({ target: environmentNodeId() }), returns: "data", repeatable: true },
      next_page: { description: "Advance to the next batch.", params: z.object({ target: environmentNodeId() }), returns: "view", repeatable: true },
      open: { description: "Open a detail view.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true },
      back: { description: "Return to the prior view.", params: z.object({ target: environmentNodeId() }), returns: "view", explorable: true }
    },
    guidance: { instructions: "Neutral symbolic environment for Wave 25 structural checks." },
    words: { view: "screen", node: "item" }
  });
}

function makeKb(env: ReturnType<typeof makeWave25Env>) {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0", id: "test.wave25.core", version: "0.1.0", name: "Wave 25 Pack",
    layer: "l2_environment", dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id], facts: [], lexicon: [], rules: []
  };
  return compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, { ...payload, digest: computeKnowledgePackDigest(payload) }], env);
}

function ingest(env: ReturnType<typeof makeWave25Env>, kb: ReturnType<typeof makeKb>, view: EnvironmentView) {
  return ingestEnvironmentView({
    environment: env, view, lexicon: kb.lexicon,
    groundText: (input) => groundAttributeText({ ...input, lexicon: kb.lexicon }),
    viewSequence: 0, observedAtMs: 1_000
  });
}

function makeCandidate(ruleId: string, action: string, targetNodeId: string, totalScore: number): ScoredCandidate {
  return {
    ruleId, ruleKind: "transition", layer: "l2_environment", evidenceGrade: "validated", bindings: {},
    scoreBreakdown: {
      formulaVersion: SCORE_FORMULA_VERSION, layer: "l2_environment", evidenceGrade: "validated",
      totalScore, tieBreakerId: ruleId, contributions: [],
      provenance: {
        supportCount: 1, distinctContextCount: 1, logicalCounterexampleCount: 0, environmentFaultCount: 0,
        specificity: 1, recencyMs: 1_000, linguisticMatchStrength: 1,
        supportIds: ["wave25"], logicalCounterexampleIds: [], source: "wave25"
      }
    },
    action: { action, targetNodeId, params: {}, safety: "read_only", requiresPermission: false, actionKey: `${action}::${targetNodeId}` },
    actionSpec: { action },
    derivationStep: {
      id: `drv_${ruleId}`, kind: "observation", sourceId: "working_memory",
      atom: { predicate: "offers_action", args: [{ kind: "nodeId", nodeId: targetNodeId }, { kind: "literal", value: action }] },
      truth: "true", children: []
    }
  };
}

describe("Wave 25.1: candidate-ranking distinguishes passive offeredOn:'shown' reads from collection actions", () => {
  it("scores passive read as 0 in scoreCandidateDataCollection while scoring read_list positively", () => {
    const env = makeWave25Env();
    const kb = makeKb(env);
    const wm = ingest(env, kb, {
      settled: true,
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Catalog Items", rowCount: 24 }, actions: ["read_list"] },
        { ref: "pager", attributes: { role: "control", label: "Next Batch" }, actions: ["next_page"] }
      ]
    });
    const gridNodeId = [...wm.nodes.values()].find((n) => n.attributes.role === "grid")!.nodeId;
    const goal: ExtractDataGoalSpec = { id: "wave25-extract", kind: "extract_data", fields: ["title", "price"], extraction: { sourceHint: "catalog items" } };

    expect(scoreCandidateDataCollection(makeCandidate("r.read", "read", gridNodeId, 50), goal, wm, env)).toBe(0);
    expect(scoreCandidateDataCollection(makeCandidate("r.read_list", "read_list", gridNodeId, 50), goal, wm, env)).toBeGreaterThan(20);
  });

  it("ignores passive read history entries in computeViewReadProgress without resetting same-view list reads", () => {
    const env = makeWave25Env();
    const kb = makeKb(env);
    const wm = ingest(env, kb, {
      settled: true,
      nodes: [
        { ref: "list_a", attributes: { role: "grid", label: "List A", rowCount: 10 }, actions: ["read_list"] },
        { ref: "list_b", attributes: { role: "list", label: "List B", rowCount: 5 }, actions: ["read_list"] },
        { ref: "note", attributes: { role: "status", label: "Summary" } }
      ]
    });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const idOf = (label: string) => [...wm.nodes.values()].find((n) => n.attributes.label === label)!.nodeId;
    const listA = idOf("List A");
    const listB = idOf("List B");
    const note = idOf("Summary");

    const progress = computeViewReadProgress({
      history: [
        { stepIndex: 0, stateSignature: wm.stateSignature, goalId: "g", actionKey: `read::${note}`, action: "read", targetNodeId: note, dataReturned: { text: "ok" } },
        { stepIndex: 1, stateSignature: wm.stateSignature, goalId: "g", actionKey: `read_list::${listA}`, action: "read_list", targetNodeId: listA, dataReturned: { rows: [{ title: "A" }] } },
        { stepIndex: 2, stateSignature: wm.stateSignature, goalId: "g", actionKey: `read::${note}`, action: "read", targetNodeId: note, dataReturned: { text: "still ok" } },
        { stepIndex: 3, stateSignature: wm.stateSignature, goalId: "g", actionKey: `read_list::${listB}`, action: "read_list", targetNodeId: listB, dataReturned: { rows: [{ title: "B" }] } }
      ],
      trackingState: undefined,
      readCollectionKeys: new Set([buildBatchReadKey(wm.stateSignature, listA), buildBatchReadKey(wm.stateSignature, listB)]),
      workingMemory: wm, inferenceState: inf, environment: env, kb
    });

    expect(progress.distinctPagesRead).toBe(1);
    expect(progress.sameViewListsRead).toBe(2);
    expect(progress.sameViewReadTargetIds.has(listA)).toBe(true);
    expect(progress.sameViewReadTargetIds.has(listB)).toBe(true);
    expect(progress.sameViewReadTargetIds.has(note)).toBe(false);
    expect(progress.unreadListCount).toBe(0);
  });

  it("does not apply list dedup/cap or collection-over-next_page priority to passive read candidates", () => {
    const env = makeWave25Env();
    const kb = makeKb(env);
    const wm = ingest(env, kb, {
      settled: true,
      nodes: [
        { ref: "grid", attributes: { role: "grid", label: "Results", rowCount: 10 }, actions: ["read_list"] },
        { ref: "pager", attributes: { role: "control", label: "Next Batch" }, actions: ["next_page"] }
      ]
    });
    const inf = runStratifiedInference({ kb, workingMemory: wm });
    const gridId = [...wm.nodes.values()].find((n) => n.attributes.role === "grid")!.nodeId;
    const pagerId = [...wm.nodes.values()].find((n) => n.attributes.label === "Next Batch")!.nodeId;
    const goal: ExtractDataGoalSpec = { id: "g", kind: "extract_data", fields: ["title"], extraction: { batchLimit: 3 } };
    const rank = (candidates: readonly ScoredCandidate[], alreadyReadThisView: boolean, progress: ReturnType<typeof computeViewReadProgress>, runnerUps: ContrastiveRunnerUp[] = []) =>
      filterAndRankSymbolicCandidates({
        candidates, activeGoal: goal, forEachTarget: undefined, forEachPhase: undefined, hasTargetItem: false,
        payloads: [], sourceDataEndIndex: undefined, inferenceState: inf, workingMemory: wm, kb, environment: env,
        viewReadProgress: progress, alreadyReadThisView, inputBindings: {}, runnerUps,
        getAlignmentCount: () => 0, fallbackCompare: (l, r) => r.scoreBreakdown.totalScore - l.scoreBreakdown.totalScore
      });

    const cappedRunnerUps: ContrastiveRunnerUp[] = [];
    const readIds = new Set([...Array.from({ length: MAX_SAME_VIEW_LIST_READS }, (_, i) => `list_${String(i)}`), gridId]);
    const afterCap = rank(
      [makeCandidate("r.read", "read", gridId, 10), makeCandidate("r.read_list", "read_list", gridId, 100)],
      true,
      { distinctPagesRead: 1, nextBatchHops: 0, pagesEntered: 1, sameViewListsRead: MAX_SAME_VIEW_LIST_READS, sameViewReadTargetIds: readIds, unreadListCount: 0, hasUnreadListOnCurrentView: false },
      cappedRunnerUps
    );
    expect(afterCap.map((c) => c.ruleId)).toEqual(["r.read"]);
    expect(cappedRunnerUps.some((r) => r.ruleId === "r.read_list" && r.reason === "cycle_detected")).toBe(true);
    expect(cappedRunnerUps.some((r) => r.ruleId === "r.read")).toBe(false);

    const unreadProgress = { distinctPagesRead: 0, nextBatchHops: 0, pagesEntered: 0, sameViewListsRead: 0, sameViewReadTargetIds: new Set<string>(), unreadListCount: 1, hasUnreadListOnCurrentView: true };
    expect(rank([makeCandidate("r.read", "read", gridId, 10), makeCandidate("r.next", "next_page", pagerId, 20)], false, unreadProgress).map((c) => c.ruleId)).toEqual(["r.next", "r.read"]);
    expect(rank([makeCandidate("r.read_list", "read_list", gridId, 10), makeCandidate("r.next", "next_page", pagerId, 20)], false, unreadProgress).map((c) => c.ruleId)).toEqual(["r.read_list", "r.next"]);
  });
});

describe("Wave 25.2: shared active-vs-compare-at price tokens across schema-aligner and extraction-field-match", () => {
  it("aligns and resolves plural 'prices' and singular 'price' identically while preserving explicit compare-at fields", () => {
    const rows = [
      { title: "Unit A", list_price: "$199.00", sale_price: "$149.00" },
      { title: "Unit B", list_price: "$299.00", sale_price: "$229.00" }
    ];
    expect(alignBatchSchema(["title", "prices"], rows).fieldToKey.get("prices")).toBe("sale_price");
    expect(alignBatchSchema(["title", "price"], rows).fieldToKey.get("price")).toBe("sale_price");
    expect(resolveRecordFieldValue(rows[0]!, "prices")).toEqual({ found: true, key: "sale_price", value: "$149.00" });
    expect(resolveRecordFieldValue(rows[0]!, "price")).toEqual({ found: true, key: "sale_price", value: "$149.00" });
    expect(extractAndShapeRecords({ goal: { id: "g-prices", kind: "extract_data", fields: ["title", "prices"] }, payloads: [{ rows }] }).rows).toEqual([
      { title: "Unit A", prices: "$149.00" },
      { title: "Unit B", prices: "$229.00" }
    ]);

    const compareRows = [{ title: "Unit C", msrp: "$320.00", sale_price: "$250.00" }, { title: "Unit D", msrp: "$420.00", sale_price: "$350.00" }];
    expect(alignBatchSchema(["title", "msrp"], compareRows).fieldToKey.get("msrp")).toBe("msrp");
    expect(resolveRecordFieldValue(compareRows[0]!, "msrp")).toEqual({ found: true, key: "msrp", value: "$320.00" });
    expect(resolveRecordFieldValue(rows[0]!, "list_price")).toEqual({ found: true, key: "list_price", value: "$199.00" });

    const msrpOnly = [{ title: "Unit E", msrp: "$320.00" }];
    expect(alignBatchSchema(["title", "price"], msrpOnly).fieldToKey.get("price")).toBe("msrp");
    expect(alignBatchSchema(["title", "prices"], msrpOnly).fieldToKey.get("prices")).toBe("msrp");
    expect(resolveRecordFieldValue(msrpOnly[0]!, "msrp")).toEqual({ found: true, key: "msrp", value: "$320.00" });
  });
});

describe("Wave 25.3: CausalVariableTracker guards against 2-view oscillation noise collapse", () => {
  const sourceView: EnvironmentView = {
    settled: true, context: { screen: "list", url: "neutral://list" },
    nodes: [
      { ref: "hdr", attributes: { role: "banner", label: "Header" } },
      { ref: "grid", attributes: { role: "grid", label: "Catalog" }, actions: ["read_list"] },
      { ref: "card_1", attributes: { role: "link", label: "Item 1" }, actions: ["open"] },
      { ref: "card_2", attributes: { role: "link", label: "Item 2" }, actions: ["open"] }
    ]
  };
  const detailView: EnvironmentView = {
    settled: true, context: { screen: "detail", url: "neutral://item/1" },
    nodes: [
      { ref: "hdr", attributes: { role: "banner", label: "Header" } },
      { ref: "title", attributes: { role: "heading", label: "Item 1 Specs" } },
      { ref: "panel", attributes: { role: "panel", label: "Specifications" } },
      { ref: "back_btn", attributes: { role: "control", label: "Back" }, actions: ["back"] }
    ]
  };

  it("does not confirm screen/url/view-unique nodes as noise across alternating read_only or reversible 2-view oscillations", () => {
    for (const safety of ["read_only", "reversible"] as const) {
      const env = makeWave25Env();
      const tracker = new CausalVariableTracker();
      let prev = ingestEnvironmentView({ environment: env, view: sourceView, viewSequence: 0, observedAtMs: 1_000 });
      const initialSource = prev;
      let sampleDetail = prev;

      for (let step = 0; step < 6; step += 1) {
        const goingToDetail = step % 2 === 0;
        const next = ingestEnvironmentView({ environment: env, view: goingToDetail ? detailView : sourceView, previous: prev, viewSequence: step + 1, observedAtMs: (step + 2) * 1_000 });
        if (step === 0) sampleDetail = next;
        const targetNodeId = [...prev.nodes.values()].find((n) => n.attributes.label === (goingToDetail ? "Item 1" : "Back"))?.nodeId;
        tracker.observeTransition(prev, next, { actionId: goingToDetail ? "open" : "back", ...(targetNodeId !== undefined ? { targetNodeId } : {}), safety, stepIndex: step });
        prev = next;
      }

      expect(tracker.isNoiseConfirmed(contextVariableKey("screen"))).toBe(false);
      expect(tracker.isNoiseConfirmed(contextVariableKey("url"))).toBe(false);
      for (const node of initialSource.nodes.values()) {
        if (node.attributes.label !== "Header") expect(tracker.isNoiseConfirmed(nodePresenceVariableKey(node.nodeId))).toBe(false);
      }
      expect(tracker.hasConfirmedNoise()).toBe(false);
      expect(computeStableStateSignature(initialSource, tracker)).not.toBe(computeStableStateSignature(sampleDetail, tracker));
    }
  });

  it("still confirms exogenous ticking attributes and single-node churn on a stable view", () => {
    const env = makeWave25Env();
    const tracker = new CausalVariableTracker();
    const makeStable = (clockText: string, includeTicker: boolean): EnvironmentView => ({
      settled: true, context: { screen: "list", timestamp: clockText },
      nodes: [
        { ref: "hdr", attributes: { role: "banner", label: "Header" } },
        { ref: "clock", attributes: { role: "status", label: "Clock", clockText }, actions: ["read"] },
        ...(includeTicker ? [{ ref: "ticker", attributes: { role: "status", label: "Ticker", clockText } }] : [])
      ]
    });
    const s0 = ingestEnvironmentView({ environment: env, view: makeStable("10:00:00", false), viewSequence: 0 });
    const s1 = ingestEnvironmentView({ environment: env, view: makeStable("10:00:01", true), previous: s0 });
    const s2 = ingestEnvironmentView({ environment: env, view: makeStable("10:00:02", false), previous: s1 });
    const clockId = [...s0.nodes.values()].find((n) => n.attributes.label === "Clock")!.nodeId;
    const tickerId = [...s1.nodes.values()].find((n) => n.attributes.label === "Ticker")!.nodeId;

    tracker.observeTransition(s0, s1, { actionId: "read", targetNodeId: clockId, safety: "read_only", stepIndex: 0 });
    tracker.observeTransition(s1, s2, { actionId: "read", targetNodeId: clockId, safety: "read_only", stepIndex: 1 });
    expect(tracker.isNoiseConfirmed(nodeAttrVariableKey(clockId, "clockText"))).toBe(true);
    expect(tracker.isNoiseConfirmed(contextVariableKey("timestamp"))).toBe(true);
    expect(tracker.isNoiseConfirmed(nodePresenceVariableKey(tickerId))).toBe(true);
  });
});
