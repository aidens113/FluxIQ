import { describe, expect, it } from "vitest";
import {
  contrastiveProofTreeSchema,
  knowledgePackSchema
} from "@fluxiq/contracts/connections";
import type { GoalSpec } from "@fluxiq/contracts/connections";
import {
  compileKnowledgeBase,
  decideNextSymbolicStep,
  induceRelationalRule,
  ingestEnvironmentView,
  runStratifiedInference,
  verifyKnowledgeBase
} from "../../../fluxiq/src/runtime/connections/index.ts";
import {
  createFluxVisualAdapter,
  createTileDiffEngine,
  createVisualEntityTracker,
  defineFluxVisualEnvironment,
  extractFrameRegions,
  prototypeSimilarity,
  renderFormScene,
  renderStorefrontScene,
  renderWorld25dScene,
  trainSymbolicVisualPack
} from "../index.ts";
import type { BoundingBox, RgbaFrame, VisualTrainingEpisode } from "../index.ts";

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

function pointInBox(px: number, py: number, box: BoundingBox): boolean {
  return px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height;
}

function cloneFrame(frame: RgbaFrame, frameIndex: number, timestampMs: number): RgbaFrame {
  return {
    width: frame.width,
    height: frame.height,
    data: new Uint8Array(frame.data),
    frameIndex,
    timestampMs
  };
}

function paintSmallPatch(frame: RgbaFrame, x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
  for (let py = y; py < y + h; py += 1) {
    for (let px = x; px < x + w; px += 1) {
      const off = (py * frame.width + px) << 2;
      frame.data[off] = r;
      frame.data[off + 1] = g;
      frame.data[off + 2] = b;
      frame.data[off + 3] = 255;
    }
  }
}

describe("FluxVisualAdapter (@fluxiq/visual-adapter)", () => {
  it("benchmarks 1920x1080 RGBA cold vs incremental dirty-tile updates under 5 ms", () => {
    const adapter = createFluxVisualAdapter({
      tileDiff: { tileSize: 32, sampleStride: 4 }
    });
    const baseScene = renderStorefrontScene({
      width: 1920,
      height: 1080,
      cardCount: 4,
      startX: 120,
      startY: 160,
      cardWidth: 260,
      cardHeight: 280,
      cardGap: 60,
      disabledCardIndex: 1
    });

    const coldResult = adapter.processFrame(baseScene.frame);
    expect(coldResult.diff.isColdFrame).toBe(true);
    expect(coldResult.entities.length).toBeGreaterThanOrEqual(4);

    // Warm up 3 incremental frames to avoid measuring one-time V8 JIT compilation in steady-state p95.
    const scratchNext = cloneFrame(baseScene.frame, 1, 16);
    for (let w = 1; w <= 3; w += 1) {
      paintSmallPatch(scratchNext, 1600, 90, 40, 24, 220, (w * 29) & 255, 64);
      adapter.processFrame({ ...scratchNext, frameIndex: w, timestampMs: w * 16 });
    }

    // Measure 30 steady-state incremental 1920x1080 frames (reusing buffer — zero 8.3 MB GC churn!).
    const tileDiffTimings: number[] = [];
    const totalTimings: number[] = [];
    for (let i = 4; i <= 33; i += 1) {
      paintSmallPatch(scratchNext, 1600, 90, 40, 24, 220, (i * 17) & 255, 64);
      const res = adapter.processFrame({ ...scratchNext, frameIndex: i, timestampMs: i * 16 });
      tileDiffTimings.push(res.diff.diffMs);
      totalTimings.push(res.totalMs);
      expect(res.diff.dirtyTileCount).toBeLessThan(12);
    }

    const diffP50 = percentile(tileDiffTimings, 50);
    const diffP95 = percentile(tileDiffTimings, 95);
    const totalP50 = percentile(totalTimings, 50);
    const totalP95 = percentile(totalTimings, 95);

    console.info(
      `[1920x1080 bench] cold=${coldResult.totalMs.toFixed(2)}ms (diff=${coldResult.diff.diffMs.toFixed(2)}ms) | ` +
        `incremental diff p50=${diffP50.toFixed(3)}ms p95=${diffP95.toFixed(3)}ms | ` +
        `incremental total p50=${totalP50.toFixed(3)}ms p95=${totalP95.toFixed(3)}ms`
    );

    expect(diffP95).toBeLessThan(5);
    expect(totalP95).toBeLessThan(5);
  });

  it("detects global scroll/pan shift vectors on 2.5D camera-panned frames", () => {
    const engine = createTileDiffEngine({ tileSize: 32, sampleStride: 4, maxShiftTiles: 4 });
    const f0 = renderWorld25dScene({ width: 960, height: 540, cameraPanX: 0, cameraPanY: 0, frameIndex: 0 });
    const f1 = renderWorld25dScene({ width: 960, height: 540, cameraPanX: 64, cameraPanY: 0, frameIndex: 1 });

    const r0 = engine.update(f0.frame);
    expect(r0.isColdFrame).toBe(true);

    const r1 = engine.update(f1.frame);
    expect(r1.isColdFrame).toBe(false);
    expect(r1.globalShift.dxTiles).toBe(2);
    expect(r1.globalShift.dxPx).toBe(64);
    expect(r1.globalShift.dyTiles).toBe(0);
    expect(r1.globalShift.confidence).toBeGreaterThan(0.25);
  });

  it("extracts Tier 1 attributes, Form controls, and stable position-invariant Tier 2 vproto IDs", () => {
    const sceneA = renderStorefrontScene({ startX: 80, startY: 120, cardCount: 2, disabledCardIndex: 1 });
    const sceneB = renderStorefrontScene({ startX: 420, startY: 260, cardCount: 2, disabledCardIndex: 1 });

    const regsA = extractFrameRegions(sceneA.frame);
    const regsB = extractFrameRegions(sceneB.frame);

    const ctaA = regsA.find((r) => r.attributes.contrastPolarity === "high_contrast_cta");
    const ctaB = regsB.find((r) => r.attributes.contrastPolarity === "high_contrast_cta");
    const mutedA = regsA.find((r) => r.attributes.contrastPolarity === "muted_inactive");

    expect(ctaA).toBeDefined();
    expect(ctaB).toBeDefined();
    expect(mutedA).toBeDefined();
    expect(ctaA!.attributes.borderStyle).toBe("rounded_box");
    expect(ctaA!.attributes.textBearing).toBe(true);
    expect(ctaA!.attributes.vprotoId).toMatch(/^vproto:[0-9a-f]{12}$/);
    // Identical control placed at completely different coordinates yields identical compact vproto ID!
    expect(ctaA!.attributes.vprotoId).toBe(ctaB!.attributes.vprotoId);
    expect(ctaA!.attributes.vprotoId).not.toBe(mutedA!.attributes.vprotoId);
    expect(prototypeSimilarity(ctaA!.signature, ctaB!.signature)).toBeGreaterThan(0.95);
    expect(prototypeSimilarity(ctaA!.signature, mutedA!.signature)).toBeLessThan(0.85);

    const form = renderFormScene();
    const formRegs = extractFrameRegions(form.frame);
    expect(formRegs.some((r) => r.attributes.shapeClass === "input_box")).toBe(true);
    expect(formRegs.some((r) => r.attributes.shapeClass === "badge")).toBe(true);
    expect(formRegs.some((r) => r.attributes.contrastPolarity === "high_contrast_cta")).toBe(true);
  });

  it("tracks entity lifecycle, hard memory cap, aligned grid groups, and modal occlusion", () => {
    const adapter = createFluxVisualAdapter({
      tracker: { entityCapacity: 32, trackAfterFrames: 1, establishAfterFrames: 2, archiveAfterMissedFrames: 2 }
    });

    const base = renderStorefrontScene({ cardCount: 3, startX: 80, startY: 160, disabledCardIndex: 2 });
    const f0 = adapter.processFrame(base.frame);
    expect(f0.entities.some((e) => e.lifecycle === "tracked")).toBe(true);

    // Second view establishes entities & groups aligned sibling cards.
    const f1 = adapter.processFrame({ ...base.frame, frameIndex: 1, timestampMs: 16 });
    expect(f1.entities.some((e) => e.lifecycle === "established")).toBe(true);
    expect(f1.relations.some((r) => r.kind === "aligned_with")).toBe(true);
    expect(f1.relations.some((r) => r.kind === "contains")).toBe(true);
    expect(f1.relations.some((r) => r.kind === "inside")).toBe(true);

    // Modal overlay appears over the storefront cards -> modal is elevated & occludes underlying cards!
    const modal = renderStorefrontScene({
      cardCount: 3,
      startX: 80,
      startY: 160,
      disabledCardIndex: 2,
      withModalOverlay: true,
      frameIndex: 2,
      timestampMs: 32
    });
    const f2 = adapter.processFrame(modal.frame);
    const modalEntity = f2.entities.find((e) => e.attributes.shapeClass === "modal_overlay");
    expect(modalEntity).toBeDefined();
    expect(modalEntity!.attributes.borderStyle).toBe("shadowed_elevated");
    expect(modalEntity!.attributes.depthLayer).toBe("foreground");

    const occludedCards = f2.entities.filter((e) => e.isOccluded);
    expect(occludedCards.length).toBeGreaterThanOrEqual(1);
    expect(f2.relations.some((r) => r.kind === "occludes" && r.fromEntityId === modalEntity!.entityId)).toBe(true);

    // Verify occluded nodes are marked hidden: true in emitted EnvironmentView.
    const findHidden = (nodes: typeof f2.view.nodes): number =>
      nodes.reduce((sum, n) => sum + (n.hidden ? 1 : 0) + (n.children ? findHidden(n.children) : 0), 0);
    expect(findHidden(f2.view.nodes)).toBeGreaterThanOrEqual(1);

    // Enforce hard working-memory cap directly on the tracker.
    const cappedTracker = createVisualEntityTracker({ entityCapacity: 16, archiveAfterMissedFrames: 1 });
    const dummyShift = { dxTiles: 0, dyTiles: 0, dxPx: 0, dyPx: 0, confidence: 0 };
    const manyRegions = Array.from({ length: 24 }, (_, idx) => ({
      tempId: `tmp_${String(idx)}`,
      bounds: { x: idx * 20, y: 10, width: 16, height: 16 },
      attributes: f1.entities[0]!.attributes,
      signature: f1.entities[0]!.signature,
      elevationScore: 0,
      localBackground: { r: 240, g: 240, b: 240 },
      edgeDensity: 0.1,
      textStripeDensity: 0,
      isFilledInterior: true
    }));
    const capRes = cappedTracker.update(manyRegions, [{ x: 0, y: 0, width: 600, height: 100 }], dummyShift, 0);
    expect(capRes.entities.length).toBeLessThanOrEqual(16);
    expect(capRes.evictedEntityIds.length).toBeGreaterThanOrEqual(8);
  });

  it("classifies 2.5D HUD, stationary world obstacle, and independently moving target reference frames", () => {
    const adapter = createFluxVisualAdapter({
      tileDiff: { tileSize: 32, sampleStride: 4, maxShiftTiles: 4 },
      tracker: { independentMotionPx: 6 }
    });

    const f0 = renderWorld25dScene({ cameraPanX: 0, targetWorldX: 500, targetWorldY: 280, frameIndex: 0, timestampMs: 0 });
    const f1 = renderWorld25dScene({ cameraPanX: 64, targetWorldX: 620, targetWorldY: 280, frameIndex: 1, timestampMs: 16 });

    adapter.processFrame(f0.frame);
    const res1 = adapter.processFrame(f1.frame);

    expect(res1.diff.globalShift.dxPx).toBe(64);
    const hud = res1.entities.find((e) => e.attributes.shapeClass === "bar");
    const hudPill = res1.entities.find(
      (e) => e.attributes.contrastPolarity === "high_contrast_cta" && e.bounds.height < 36
    );
    const target = res1.entities.find(
      (e) => e.attributes.contrastPolarity === "high_contrast_cta" && e.bounds.height >= 45
    );
    const obstacle = res1.entities.find(
      (e) =>
        e.attributes.shapeClass !== "bar" &&
        e.attributes.contrastPolarity === "light_on_dark" &&
        e.bounds.width >= 80 &&
        e.bounds.height >= 80
    );

    expect(hud).toBeDefined();
    expect(hud!.attributes.referenceFrame).toBe("observer_relative");
    expect(hudPill).toBeDefined();
    expect(hudPill!.attributes.referenceFrame).toBe("observer_relative");
    expect(obstacle).toBeDefined();
    expect(obstacle!.attributes.referenceFrame).toBe("world_stationary");
    expect(target).toBeDefined();
    expect(target!.attributes.referenceFrame).toBe("independently_moving");
  });

  it("trains Tier 3 symbolic rules from labeled Scenes A/B and solves unseen pixel-only Scene C via Core decideNextSymbolicStep (0 LLM, 0 DOM)", () => {
    const env = defineFluxVisualEnvironment();

    // Render Scenes A & B with privileged ground-truth labels (including disabled counterexample + transient fault).
    const sceneA = renderStorefrontScene({
      cardCount: 2,
      startX: 80,
      startY: 120,
      disabledCardIndex: 1,
      frameIndex: 0
    });
    const sceneB = renderStorefrontScene({
      cardCount: 2,
      startX: 260,
      startY: 180,
      disabledCardIndex: 0,
      frameIndex: 1
    });

    const episodes: VisualTrainingEpisode[] = [
      {
        episodeId: "ep_a_pos",
        contextKey: "store_layout_a",
        beforeFrame: sceneA.frame,
        privilegedLabels: sceneA.labels,
        action: "activate",
        targetLabelId: "cta_0",
        outcome: "matched",
        observedAtMs: 1_000
      },
      {
        episodeId: "ep_b_pos",
        contextKey: "store_layout_b",
        beforeFrame: sceneB.frame,
        privilegedLabels: sceneB.labels,
        action: "activate",
        targetLabelId: "cta_1",
        outcome: "matched",
        observedAtMs: 2_000
      },
      {
        episodeId: "ep_a_disabled_neg",
        contextKey: "store_layout_a",
        beforeFrame: sceneA.frame,
        privilegedLabels: sceneA.labels,
        action: "activate",
        targetLabelId: "cta_1",
        outcome: "unexpected",
        observedAtMs: 1_500
      },
      {
        episodeId: "ep_b_fault",
        contextKey: "store_layout_b",
        beforeFrame: sceneB.frame,
        privilegedLabels: sceneB.labels,
        action: "activate",
        targetLabelId: "cta_0",
        outcome: "transport_error",
        errorKind: "timeout",
        observedAtMs: 2_500
      }
    ];

    const trained = trainSymbolicVisualPack({
      packId: "flux-visual-store-l2",
      version: "1.0.0",
      name: "Learned Visual Storefront Affordances",
      environment: env,
      episodes,
      induceRelationalRule: (input) =>
        induceRelationalRule(input as Parameters<typeof induceRelationalRule>[0])
    });

    expect(trained.ok).toBe(true);
    expect(() => knowledgePackSchema.parse(trained.pack)).not.toThrow();
    expect(trained.inducedTransitionRules.length).toBe(1);
    expect(trained.prototypeFacts.length).toBeGreaterThanOrEqual(2);

    // Hard Observability Projection Gate: zero privileged keys leaked into KnowledgePack!
    expect(trained.observabilityReport.rejectedPrivilegedAttributes).toEqual([
      "host_disabled",
      "host_kind",
      "price_cents",
      "sku"
    ]);
    const serializedPack = JSON.stringify(trained.pack);
    expect(serializedPack).not.toContain("host_kind");
    expect(serializedPack).not.toContain("host_disabled");
    expect(serializedPack).not.toContain("price_cents");
    expect(serializedPack).not.toContain("SKU-");
    expect(serializedPack).not.toContain("edgeBins");
    expect(serializedPack).not.toContain("dHashHi");

    // Verify induced pack cleanly with Core's Static Knowledge Verifier.
    const verification = verifyKnowledgeBase([trained.pack], env);
    expect(verification.ok).toBe(true);
    const kb = compileKnowledgeBase([trained.pack], env);

    // Render UNSEEN pixel-only Scene C: shifted far right & down, card 0 disabled, card 1 enabled.
    const unseenSceneC = renderStorefrontScene({
      width: 1280,
      height: 720,
      cardCount: 2,
      startX: 540,
      startY: 310,
      cardGap: 68,
      disabledCardIndex: 0,
      frameIndex: 0
    });
    const expectedDisabledCtaBox = unseenSceneC.labels.find((l) => l.labelId === "cta_0")!.bounds;
    const expectedEnabledCtaBox = unseenSceneC.labels.find((l) => l.labelId === "cta_1")!.bounds;

    // Inference runs strictly on PURE PIXELS (zero labels passed!).
    const adapter = createFluxVisualAdapter();
    const frameC = adapter.processFrame(unseenSceneC.frame);

    // Feed adapter's EnvironmentView directly into Core's WorkingMemory + K3 Inference + Planner!
    const workingMemory = ingestEnvironmentView({
      environment: env,
      view: frameC.view,
      observedAtMs: 5_000
    });

    // Confirm internal entity_key and bounding boxes NEVER leaked into Core WorkingMemory nodes.
    for (const node of workingMemory.nodes.values()) {
      expect(node.attributes.entity_key).toBeUndefined();
      expect(node.attributes.bounds).toBeUndefined();
      expect(node.attributes.centerX).toBeUndefined();
      expect(node.attributes.centerY).toBeUndefined();
    }

    const coreTopologyFacts = frameC.buildCoreTopologyFacts(
      workingMemory.resolveRef,
      workingMemory.nodes.keys()
    );
    const inferenceState = runStratifiedInference({
      kb,
      workingMemory,
      extraFacts: coreTopologyFacts.map((atom, idx) => ({
        id: `topo_${String(idx)}`,
        predicate: atom.predicate,
        args: [...atom.args],
        layer: "l3_task" as const,
        evidenceGrade: "observed_fact" as const,
        source: "visual_adapter.topology"
      }))
    });

    const goal: GoalSpec = {
      id: "activate-primary-cta-pixel-only",
      kind: "achieve_facts",
      facts: [{ atom: { predicate: "workflow_status", args: [{ kind: "literal", value: "completed" }] } }]
    };

    const decision = decideNextSymbolicStep({
      kb,
      workingMemory,
      inferenceState,
      goal,
      environment: env,
      nowMs: 5_000
    });

    // Proves 0 LLM calls, 0 DOM access, schema-valid ContrastiveProofTree, exact pixel target!
    expect(decision.status).toBe("act");
    expect(() => contrastiveProofTreeSchema.parse(decision.proofTree)).not.toThrow();
    expect(decision.proofTree.winner?.ruleId).toBe("flux-visual-store-l2.visual_activate");
    expect(decision.action?.action).toBe("activate");
    expect(decision.action?.targetNodeId).toBeDefined();

    // Resolve chosen Core nodeId back through private ref -> client adapter pixel center!
    const chosenRef = workingMemory.resolveRef(decision.action!.targetNodeId!);
    expect(chosenRef).toBeDefined();
    const geom = frameC.resolveGeometry(chosenRef!);
    expect(geom).toBeDefined();
    expect(pointInBox(geom!.centerX, geom!.centerY, expectedEnabledCtaBox)).toBe(true);
    expect(pointInBox(geom!.centerX, geom!.centerY, expectedDisabledCtaBox)).toBe(false);
  });
});
