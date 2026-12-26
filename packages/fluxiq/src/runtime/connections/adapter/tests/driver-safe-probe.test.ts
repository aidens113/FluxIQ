import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z
} from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { decideNextSymbolicStep } from "../../planner/index.ts";
import { runSymbolicFluxNode } from "../index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

describe("Symbolic FluxNode driver safe-probe isolation", () => {
  it("isolates safe_probe single-node reads from batchesRead and dataReturned while retaining recordings", async () => {
    const probeEnv = defineEnvironment({
      id: "safe-probe-isolation-env",
      title: "Safe Probe Isolation Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 3, compare: "text" },
        view_state: { weight: 3, compare: "exact" }
      },
      identity: { idFrom: ["role", "label", "view_state"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        read: {
          description: "Read one node.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data",
          explorable: true
        },
        read_list: {
          description: "Read rows.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data"
        }
      },
      guidance: { instructions: "Read values safely." },
      words: { view: "screen", node: "item" }
    });

    const readCollectionRule: TransitionRule = {
      kind: "transition",
      id: "l2.trans.read-collection",
      name: "Read collection",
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
        supportIds: ["safe-probe-test"],
        logicalCounterexampleIds: [],
        source: "safe-probe-test"
      },
      when: [
        whenClause(atom("active_goal_kind", lit("extract_data"))),
        whenClause(atom("node_attr", v("list", "nodeId"), lit("role"), lit("list"))),
        whenClause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
      ],
      do: { action: "read_list", target: v("list", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };

    const packPayload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "test.safe-probe.l2",
      version: "0.1.0",
      name: "Safe Probe Pack",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: [readCollectionRule]
    };
    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, { ...packPayload, digest: computeKnowledgePackDigest(packPayload) }],
      probeEnv
    );

    let probed = false;
    const view = () => ({
      settled: true,
      nodes: [
        probed
          ? { ref: "items", attributes: { role: "list", label: "Items", view_state: "ready" }, actions: ["read_list"] }
          : { ref: "probe", attributes: { role: "field", label: "Status", view_state: "initial" }, actions: ["read"] }
      ]
    });

    const observed: Array<readonly [number | undefined, number]> = [];
    const gapSources: string[] = [];
    const outcome = await runSymbolicFluxNode({
      environment: probeEnv,
      kb,
      getView: view,
      verifyOffline: () => ({ ok: true }),
      goal: {
        id: "seq-probe-extract",
        kind: "sequence",
        steps: [
          {
            id: "step-ready",
            kind: "achieve_facts",
            facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("view_state"), lit("ready")))]
          },
          { id: "step-extract", kind: "extract_data", fields: ["title"], extraction: { batchLimit: 1 } }
        ]
      },
      dispatch: (req) => {
        if (req.action === "read") {
          probed = true;
          return { ok: true, data: { value: "probed-status" }, view: view() };
        }
        return {
          ok: true,
          data: { rows: [{ title: "Extracted Item" }], coverage: { more: false } },
          view: view()
        };
      },
      decideStep: (stepInput) => {
        observed.push([stepInput.runState?.batchesRead, stepInput.dataReturned?.length ?? 0]);
        return decideNextSymbolicStep(stepInput);
      },
      onGapResolution: (res) => {
        if (res.status === "resolved") gapSources.push(res.source);
      }
    });

    expect(gapSources).toEqual(["safe_probe"]);
    expect(outcome.status).toBe("achieved");
    expect(observed).toEqual([[undefined, 0], [0, 0], [1, 1]]);
    expect(outcome.dataReturned).toEqual([{ rows: [{ title: "Extracted Item" }], coverage: { more: false } }]);
    expect(outcome.recordings[0]?.dispatchResult.data).toEqual({ value: "probed-status" });
    expect(outcome.recordings[0]?.diff.dataReturned).toEqual({ value: "probed-status" });
  });

  it("recovers from a read_only dispatch failure by selecting the second-best candidate while preserving single-candidate failure semantics", async () => {
    const recoveryEnv = defineEnvironment({
      id: "read-only-recovery-env",
      title: "Read-Only Recovery Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 3, compare: "text" },
        view_state: { weight: 3, compare: "exact" }
      },
      identity: { idFrom: ["role", "label", "view_state"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        activate: {
          description: "Activate a control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      guidance: { instructions: "Activate controls." },
      words: { view: "screen", node: "item" }
    });

    const primaryActivateRule: TransitionRule = {
      kind: "transition",
      id: "l2.trans.activate-primary",
      name: "Activate primary trigger control",
      layer: "l2_environment",
      evidenceGrade: "validated",
      provenance: {
        supportCount: 20,
        distinctContextCount: 5,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 4,
        recencyMs: 2_000,
        linguisticMatchStrength: 1,
        supportIds: ["recovery-test-primary"],
        logicalCounterexampleIds: [],
        source: "recovery-test"
      },
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("primary_trigger"))),
        whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
      ],
      do: { action: "activate", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };
    const fallbackActivateRule: TransitionRule = {
      kind: "transition",
      id: "l2.trans.activate-fallback",
      name: "Activate fallback trigger control",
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
        supportIds: ["recovery-test-fallback"],
        logicalCounterexampleIds: [],
        source: "recovery-test"
      },
      when: [
        whenClause(atom("active_goal_kind", lit("achieve_facts"))),
        whenClause(atom("node_attr", v("ctrl", "nodeId"), lit("role"), lit("fallback_trigger"))),
        whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
      ],
      do: { action: "activate", target: v("ctrl", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };

    const packPayload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "test.read-only-recovery.l2",
      version: "0.1.0",
      name: "Read-Only Recovery Pack",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: [primaryActivateRule, fallbackActivateRule]
    };
    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, { ...packPayload, digest: computeKnowledgePackDigest(packPayload) }],
      recoveryEnv
    );
    const goal = {
      id: "reach-opened-state",
      kind: "achieve_facts" as const,
      facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("view_state"), lit("opened")))]
    };

    // Case 1: Two candidates — primary fails recoverably, fallback succeeds and achieves goal.
    let opened = false;
    const multiView = () => ({
      settled: true,
      nodes: opened
        ? [{ ref: "result", attributes: { role: "status", label: "Done", view_state: "opened" } }]
        : [
            { ref: "trigger-a", attributes: { role: "primary_trigger", label: "Alpha", view_state: "closed" }, actions: ["activate"] },
            { ref: "trigger-b", attributes: { role: "fallback_trigger", label: "Beta", view_state: "closed" }, actions: ["activate"] }
          ]
    });
    const attemptedMulti: string[] = [];
    const recoveredOutcome = await runSymbolicFluxNode({
      environment: recoveryEnv,
      kb,
      goal,
      getView: multiView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        const ref = req.targetRef ?? "";
        attemptedMulti.push(ref);
        if (ref === "trigger-a") {
          return { ok: false, error: "Control did not respond.", view: multiView() };
        }
        opened = true;
        return { ok: true, view: multiView() };
      }
    });

    expect(recoveredOutcome.status).toBe("achieved");
    expect(attemptedMulti).toEqual(["trigger-a", "trigger-b"]);
    expect(recoveredOutcome.recordings).toHaveLength(1);
    expect(recoveredOutcome.recordings[0]?.dispatchResult.ok).toBe(true);

    // Case 2: Single candidate — recoverable failure leaves no alternative -> action_dispatch_failed.
    const singleView = () => ({
      settled: true,
      nodes: [
        { ref: "only-trigger", attributes: { role: "primary_trigger", label: "Only", view_state: "closed" }, actions: ["activate"] }
      ]
    });
    const attemptedSingle: string[] = [];
    const singleFailureOutcome = await runSymbolicFluxNode({
      environment: recoveryEnv,
      kb,
      goal,
      getView: singleView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        attemptedSingle.push(req.targetRef ?? "");
        return { ok: false, error: "Control did not respond.", view: singleView() };
      }
    });

    expect(singleFailureOutcome.status).toBe("failed");
    expect(singleFailureOutcome.endingCode).toBe("action_dispatch_failed");
    expect(singleFailureOutcome.reason).toBe("Control did not respond.");
    expect(attemptedSingle).toEqual(["only-trigger"]);

    // Case 3: Hard-block error aborts immediately even when a second candidate exists.
    opened = false;
    const attemptedHardBlock: string[] = [];
    const hardBlockOutcome = await runSymbolicFluxNode({
      environment: recoveryEnv,
      kb,
      goal,
      getView: multiView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        attemptedHardBlock.push(req.targetRef ?? "");
        return { ok: false, error: "captcha_blocked: verification required", view: multiView() };
      }
    });

    expect(hardBlockOutcome.status).toBe("failed");
    expect(hardBlockOutcome.endingCode).toBe("action_dispatch_failed");
    expect(hardBlockOutcome.reason).toContain("captcha_blocked");
    expect(attemptedHardBlock).toEqual(["trigger-a"]);

    // Case 4: Recoverable read-only failure where stateSignature drifts slightly on failure
    // must NOT retry the dead control a second time (both with fallback and single-candidate).
    opened = false;
    let driftTick = 0;
    const driftingMultiView = () => ({
      settled: true,
      nodes: opened
        ? [{ ref: "result", attributes: { role: "status", label: "Done", view_state: "opened" } }]
        : [
            { ref: "trigger-a", attributes: { role: "primary_trigger", label: "Alpha", view_state: "closed" }, actions: ["activate"] },
            { ref: "trigger-b", attributes: { role: "fallback_trigger", label: "Beta", view_state: "closed" }, actions: ["activate"] },
            { ref: "volatile", attributes: { role: "status", label: `Tick ${String(driftTick)}`, view_state: "closed" } }
          ]
    });
    const attemptedDriftingMulti: string[] = [];
    const driftingMultiOutcome = await runSymbolicFluxNode({
      environment: recoveryEnv,
      kb,
      goal,
      getView: driftingMultiView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        const ref = req.targetRef ?? "";
        attemptedDriftingMulti.push(ref);
        if (ref === "trigger-a") {
          driftTick += 1;
          return { ok: false, error: "Dead read-only control did not respond.", view: driftingMultiView() };
        }
        opened = true;
        return { ok: true, view: driftingMultiView() };
      }
    });
    expect(driftingMultiOutcome.status).toBe("achieved");
    expect(attemptedDriftingMulti).toEqual(["trigger-a", "trigger-b"]);

    let singleDriftTick = 0;
    const driftingSingleView = () => ({
      settled: true,
      nodes: [
        { ref: "only-trigger", attributes: { role: "primary_trigger", label: "Only", view_state: "closed" }, actions: ["activate"] },
        { ref: "volatile", attributes: { role: "status", label: `Tick ${String(singleDriftTick)}`, view_state: "closed" } }
      ]
    });
    const attemptedDriftingSingle: string[] = [];
    const driftingSingleOutcome = await runSymbolicFluxNode({
      environment: recoveryEnv,
      kb,
      goal,
      getView: driftingSingleView,
      verifyOffline: () => ({ ok: true }),
      dispatch: (req) => {
        attemptedDriftingSingle.push(req.targetRef ?? "");
        singleDriftTick += 1;
        return { ok: false, error: "Dead read-only control did not respond.", view: driftingSingleView() };
      }
    });
    expect(driftingSingleOutcome.status).toBe("failed");
    expect(driftingSingleOutcome.endingCode).toBe("action_dispatch_failed");
    expect(attemptedDriftingSingle).toEqual(["only-trigger"]);
  });

  it("skips text grounding in ingestSanitizedView when input.kb.lexicon is empty", async () => {
    const emptyLexEnv = defineEnvironment({
      id: "empty-lexicon-ingest-env",
      title: "Empty Lexicon Ingest Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {},
      guidance: { instructions: "Observe view." },
      words: { view: "screen", node: "item" }
    });
    const emptyKb = compileKnowledgeBase([], emptyLexEnv);
    let observedTextTokensCount = -1;
    let observedPhraseConceptCount = -1;

    const outcome = await runSymbolicFluxNode({
      environment: emptyLexEnv,
      kb: emptyKb,
      goal: {
        id: "check-present",
        kind: "achieve_facts",
        facts: [whenClause(atom("node_attr", v("n", "nodeId"), lit("role"), lit("heading")))]
      },
      getView: () => ({
        settled: true,
        nodes: [{ ref: "h1", attributes: { role: "heading", label: "Add to cart $19.99" } }]
      }),
      dispatch: () => ({ ok: true }),
      decideStep: (stepInput) => {
        observedTextTokensCount = stepInput.workingMemory.observationsByPredicate.get("text_tokens")?.length ?? 0;
        observedPhraseConceptCount = stepInput.workingMemory.observationsByPredicate.get("phrase_concept")?.length ?? 0;
        return decideNextSymbolicStep(stepInput);
      },
      verifyOffline: () => ({ ok: true })
    });

    expect(outcome.status).toBe("achieved");
    expect(observedTextTokensCount).toBe(0);
    expect(observedPhraseConceptCount).toBe(0);
  });
});
