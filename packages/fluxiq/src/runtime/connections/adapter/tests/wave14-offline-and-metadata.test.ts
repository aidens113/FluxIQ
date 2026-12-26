import { describe, expect, it } from "vitest";
import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  ExtractDataGoalSpec,
  FactAtom,
  FactTerm,
  GoalSpec,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type Environment,
  type EnvironmentNode,
  type EnvironmentNodeAttributeMap,
  type EnvironmentNodeAttributeValue,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  replayCompiledSymbolicFlow,
  verifyCompiledFlowOffline,
  type SymbolicRecordedStep
} from "../../flow-compiler/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { compilePlainEnglishGoal } from "../../goal-compiler/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import {
  evaluateGoalSatisfaction,
  extractAndShapeRecords
} from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import { runSymbolicFluxNode, type SymbolicFluxNodeTraceRecording } from "../index.ts";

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

function toAttrMap(raw: Readonly<Record<string, JsonValue>>): EnvironmentNodeAttributeMap {
  const out: EnvironmentNodeAttributeMap = {};
  for (const [k, val] of Object.entries(raw)) {
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      out[k] = val as EnvironmentNodeAttributeValue;
    }
  }
  return out;
}

function buildStepsAndViews(env: Environment, recordings: readonly SymbolicFluxNodeTraceRecording[]): {
  readonly steps: readonly SymbolicRecordedStep[];
  readonly views: readonly EnvironmentView[];
  readonly beforeViews: readonly EnvironmentView[];
  readonly dataReturnedByStep: Readonly<Record<number, JsonValue>>;
} {
  const views: EnvironmentView[] = [];
  const beforeViews: EnvironmentView[] = [];
  const dataReturnedByStep: Record<number, JsonValue> = {};
  const steps: SymbolicRecordedStep[] = recordings.map((rec, idx) => {
    expect(rec.stepIndex).toBe(idx);
    if (idx === 0) views.push(rec.beforeView);
    else expect(rec.beforeStateSignature).toBe(recordings[idx - 1]!.afterStateSignature);
    beforeViews.push(rec.beforeView);
    views.push(rec.afterView);
    if (rec.dispatchResult.data !== undefined) {
      dataReturnedByStep[idx] = rec.dispatchResult.data;
    }
    const targetIdentityRecord =
      rec.action.targetNodeId !== undefined && rec.action.targetNodeAttributes !== undefined
        ? createSymbolicStepIdentityRecord(env, {
            ref: "",
            attributes: toAttrMap(rec.action.targetNodeAttributes)
          })
        : undefined;
    return {
      stepIndex: idx,
      action: rec.action.action,
      ...(targetIdentityRecord !== undefined ? { targetIdentityRecord } : {}),
      paramsWithoutSecrets: rec.action.params,
      safety: rec.action.safety,
      expectedDiff: rec.diff,
      beforeViewSignature: rec.beforeStateSignature,
      afterViewSignature: rec.afterStateSignature
    };
  });
  return { steps, views, beforeViews, dataReturnedByStep };
}

function remapRefs(view: EnvironmentView, prefix: string): EnvironmentView {
  const remapNodes = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] =>
    nodes.map((node) => ({
      ...node,
      ref: `${prefix}:${node.ref}`,
      ...(node.children !== undefined ? { children: remapNodes(node.children) } : {})
    }));
  return { ...view, nodes: remapNodes(view.nodes) };
}

function buildTestMetaEnv() {
  return defineEnvironment({
    id: "wave14-metadata-env",
    title: "Wave 14 Metadata Env",
    runtime: "neutral",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" }
    },
    identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: { description: "Activate control.", params: z.object({}), returns: "view" }
    },
    guidance: { instructions: "Evaluate extracted records neutrally." },
    words: { view: "screen", node: "item" }
  });
}

describe("Wave 14: dead safe-probe suppression, duplicate target disambiguation, and camelCase metadata extraction", () => {
  it("omits dead no-effect safe probes from recordings so duplicate-node Audio Advice-shaped runs verify offline", async () => {
    const env = defineEnvironment({
      id: "wave14-audio-advice-env",
      title: "Wave 14 Audio Advice Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" },
        view_state: { weight: 2, compare: "exact" }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        read: {
          description: "Read text from a single node.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data",
          explorable: true
        },
        read_list: {
          description: "Read rows from a collection.",
          params: z.object({ target: environmentNodeId() }),
          returns: "data"
        }
      },
      guidance: { instructions: "Extract catalog rows safely." },
      words: { view: "screen", node: "item" }
    });

    let readCalls = 0;
    const dupLinksView: EnvironmentView = {
      settled: true,
      context: { screen: "catalog_results" },
      nodes: [
        { ref: "dup-link-1", attributes: { role: "link", label: "Catalog Item" }, actions: ["read"] },
        { ref: "dup-link-2", attributes: { role: "link", label: "Catalog Item" }, actions: ["read"] },
        { ref: "results-grid", attributes: { role: "list", label: "Products", view_state: "ready" }, actions: ["read_list"] }
      ]
    };

    const readListRule: TransitionRule = {
      kind: "transition",
      id: "wave14.read-list-after-step",
      name: "Read list once ready",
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
        supportIds: ["wave14"],
        logicalCounterexampleIds: [],
        source: "wave14"
      },
      when: [
        whenClause(atom("node_attr", v("list", "nodeId"), lit("view_state"), lit("ready"))),
        whenClause(atom("offers_action", v("list", "nodeId"), lit("read_list")))
      ],
      do: { action: "read_list", target: v("list", "nodeId") },
      expect: [],
      safety: "read_only",
      enabled: true
    };
    const packPayload: KnowledgePackDigestInput = {
      schemaVersion: "1.0.0",
      id: "test.wave14.probe",
      version: "0.1.0",
      name: "Wave 14 Probe Pack",
      layer: "l2_environment",
      dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
      facts: [],
      lexicon: [],
      rules: [readListRule]
    };
    const kb = compileKnowledgeBase(
      [FLUXIQ_GLOBAL_MODEL_V0, { ...packPayload, digest: computeKnowledgePackDigest(packPayload) }],
      env
    );

    const view = (): EnvironmentView =>
      readCalls < 2
        ? {
            settled: true,
            context: { screen: "catalog_results" },
            nodes: [
              { ref: "dup-link-1", attributes: { role: "link", label: "Catalog Item" }, actions: ["read"] },
              { ref: "dup-link-2", attributes: { role: "link", label: "Catalog Item" }, actions: ["read"] }
            ]
          }
        : dupLinksView;

    const outcome = await runSymbolicFluxNode({
      environment: env,
      kb,
      goal: {
        id: "extract-audio-advice",
        kind: "extract_data",
        fields: ["title", "price"],
        extraction: { batchLimit: 1 }
      },
      options: { reasoner: "symbolic", recordings: true, offlineEngine: true, teacherOnGap: "off" },
      getView: view,
      dispatch: (req) => {
        if (req.action === "read") {
          readCalls += 1;
          // First read succeeds with zero state change (dead probe -> must NOT be recorded!).
          // Second read reveals the list container (state changes -> MUST be recorded!).
          return { ok: true, data: { text: "Catalog Item" }, view: view() };
        }
        return {
          ok: true,
          data: { rows: [{ title: "Ortofon 2M Series Screws", price: "$5.99" }], coverage: { more: false } },
          view: view()
        };
      },
      verifyOffline: (recordings) => {
        const built = buildStepsAndViews(env, recordings);
        const compiled = compileSymbolicTraceToFlow({
          flowId: "wave14/audio-advice",
          name: "Audio Advice Catalog",
          environment: env,
          steps: built.steps
        });
        const verified = verifyCompiledFlowOffline({
          flow: compiled,
          recordings: [{ recordingId: "rec", views: built.views, dataReturnedByStep: built.dataReturnedByStep }],
          environment: env
        });
        return {
          ok: verified.ok,
          checkedSteps: verified.stepsVerified,
          ...(verified.ok ? {} : { reason: verified.issues.map((i) => `${i.code}: ${i.message}`).join("; ") })
        };
      }
    });

    expect(outcome.status).toBe("achieved");
    expect(outcome.offline.status).toBe("verified");
    expect(readCalls).toBe(2);
    // Only the state-changing read probe and read_list remain — dead no-effect read #1 was dropped.
    expect(outcome.recordings).toHaveLength(2);
    expect(outcome.recordings.map((r) => r.action.action)).toEqual(["read", "read_list"]);
    expect(outcome.recordings[0]?.beforeStateSignature).not.toBe(outcome.recordings[0]?.afterStateSignature);
  });

  it("disambiguates duplicate-attribute responsive controls via ancestor records, occurrenceIndex, and exact-signature diff fallback", async () => {
    const env = defineEnvironment({
      id: "wave14-responsive-sort-env",
      title: "Wave 14 Responsive Sort Env",
      runtime: "neutral",
      attributes: {
        role: { weight: 3, compare: "exact" },
        label: { weight: 4, compare: "text" },
        surface: { weight: 0, compare: "exact" },
        view_state: { state: true }
      },
      identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
      actions: {
        click: {
          description: "Click a control.",
          params: z.object({ target: environmentNodeId() }),
          returns: "view"
        }
      },
      guidance: { instructions: "Operate sort controls." },
      words: { view: "screen", node: "item" }
    });

    // Case A: Duplicate links under distinct parent containers (desktop toolbar vs mobile drawer).
    const distinctParentsBefore: EnvironmentView = {
      settled: true,
      context: { screen: "tires" },
      nodes: [
        {
          ref: "desktop-toolbar",
          attributes: { role: "toolbar", surface: "desktop" },
          children: [
            { ref: "sort-desktop", attributes: { role: "link", label: "Price: Low to High" }, actions: ["click"] }
          ]
        },
        {
          ref: "mobile-drawer",
          attributes: { role: "drawer", surface: "mobile" },
          children: [
            { ref: "sort-mobile", attributes: { role: "link", label: "Price: Low to High" }, actions: ["click"] }
          ]
        }
      ]
    };
    const distinctParentsAfter: EnvironmentView = {
      ...distinctParentsBefore,
      context: { screen: "tires_sorted" }
    };

    const wmDistinctBefore = ingestEnvironmentView({ environment: env, view: distinctParentsBefore, viewSequence: 0 });
    const wmDistinctAfter = ingestEnvironmentView({ environment: env, view: distinctParentsAfter, previous: wmDistinctBefore, viewSequence: 1 });
    const mobileNodeId = [...wmDistinctBefore.nodes.keys()].find((id) => wmDistinctBefore.resolveRef(id) === "sort-mobile")!;
    expect(mobileNodeId).toBeDefined();

    const stepWithParents: SymbolicRecordedStep = {
      stepIndex: 0,
      action: "click",
      targetIdentityRecord: createSymbolicStepIdentityRecord(env, {
        ref: "",
        attributes: { role: "link", label: "Price: Low to High" }
      }),
      paramsWithoutSecrets: {},
      safety: "read_only",
      expectedDiff: { ...wmDistinctAfter.diffFromPrevious!, targetNodeId: mobileNodeId },
      beforeViewSignature: wmDistinctBefore.stateSignature,
      afterViewSignature: wmDistinctAfter.stateSignature
    };

    const compiledWithParents = compileSymbolicTraceToFlow({
      flowId: "wave14/sort-distinct-parents",
      name: "Sort Distinct Parents",
      environment: env,
      steps: [stepWithParents],
      beforeViews: [distinctParentsBefore]
    });
    expect(compiledWithParents.steps[0]?.targetDisambiguator?.ancestorIdentityRecords).toEqual([
      { attributes: { role: "drawer" } }
    ]);
    expect(compiledWithParents.steps[0]?.targetDisambiguator?.occurrenceIndex).toBeUndefined();

    // Passes offline verification on both original and ref-remapped views, and selects mobile link on replay!
    const remappedBefore = remapRefs(distinctParentsBefore, "r2");
    const remappedAfter = remapRefs(distinctParentsAfter, "r2");
    expect(
      verifyCompiledFlowOffline({
        flow: compiledWithParents,
        recordings: [
          { recordingId: "orig", views: [distinctParentsBefore, distinctParentsAfter] },
          { recordingId: "remap", views: [remappedBefore, remappedAfter] }
        ],
        environment: env
      }).ok
    ).toBe(true);

    const clickedParentRefs: string[] = [];
    const replayParents = await replayCompiledSymbolicFlow({
      flow: compiledWithParents,
      environment: env,
      captureView: () => remappedBefore,
      dispatch: (call) => {
        clickedParentRefs.push(String(call.params.target));
        return { ok: true, view: remappedAfter };
      }
    });
    expect(replayParents.ok).toBe(true);
    expect(clickedParentRefs).toEqual(["r2:sort-mobile"]);

    // Case B: Identical links with identical parents -> deterministic occurrenceIndex + expectedMatchCount.
    const identicalBefore: EnvironmentView = {
      settled: true,
      context: { screen: "tires" },
      nodes: [
        {
          ref: "container-a",
          attributes: { role: "region" },
          children: [{ ref: "sort-0", attributes: { role: "link", label: "Price: Low to High" }, actions: ["click"] }]
        },
        {
          ref: "container-b",
          attributes: { role: "region" },
          children: [{ ref: "sort-1", attributes: { role: "link", label: "Price: Low to High" }, actions: ["click"] }]
        }
      ]
    };
    const identicalAfter: EnvironmentView = { ...identicalBefore, context: { screen: "tires_sorted" } };
    const wmIdentBefore = ingestEnvironmentView({ environment: env, view: identicalBefore, viewSequence: 0 });
    const wmIdentAfter = ingestEnvironmentView({ environment: env, view: identicalAfter, previous: wmIdentBefore, viewSequence: 1 });
    const secondNodeId = [...wmIdentBefore.nodes.keys()].find((id) => wmIdentBefore.resolveRef(id) === "sort-1")!;

    const stepIdentical: SymbolicRecordedStep = {
      stepIndex: 0,
      action: "click",
      targetIdentityRecord: createSymbolicStepIdentityRecord(env, {
        ref: "",
        attributes: { role: "link", label: "Price: Low to High" }
      }),
      paramsWithoutSecrets: {},
      safety: "read_only",
      expectedDiff: { ...wmIdentAfter.diffFromPrevious!, targetNodeId: secondNodeId },
      beforeViewSignature: wmIdentBefore.stateSignature,
      afterViewSignature: wmIdentAfter.stateSignature
    };

    const compiledOcc = compileSymbolicTraceToFlow({
      flowId: "wave14/sort-occurrence",
      name: "Sort Occurrence",
      environment: env,
      steps: [stepIdentical],
      beforeViews: [identicalBefore]
    });
    expect(compiledOcc.steps[0]?.targetDisambiguator).toEqual({
      occurrenceIndex: 1,
      expectedMatchCount: 2
    });
    expect(
      verifyCompiledFlowOffline({
        flow: compiledOcc,
        recordings: [remapRefs(identicalBefore, "s2"), remapRefs(identicalAfter, "s2")],
        environment: env
      }).ok
    ).toBe(true);

    const clickedOccRefs: string[] = [];
    const replayOcc = await replayCompiledSymbolicFlow({
      flow: compiledOcc,
      environment: env,
      captureView: () => remapRefs(identicalBefore, "s2"),
      dispatch: (call) => {
        clickedOccRefs.push(String(call.params.target));
        return { ok: true, view: remapRefs(identicalAfter, "s2") };
      }
    });
    expect(replayOcc.ok).toBe(true);
    expect(clickedOccRefs).toEqual(["s2:sort-1"]);

    // Fail-closed checks: out-of-bounds occurrenceIndex, missing disambiguator without nodeId, and count drift (3 vs 2).
    const oobFlow = compileSymbolicTraceToFlow({
      flowId: "wave14/sort-oob",
      name: "Sort OOB",
      environment: env,
      steps: [{ ...stepIdentical, targetDisambiguator: { occurrenceIndex: 5, expectedMatchCount: 2 } }]
    });
    expect(
      verifyCompiledFlowOffline({ flow: oobFlow, recordings: [identicalBefore, identicalAfter], environment: env }).issues.some(
        (i) => i.code === "target_ambiguous"
      )
    ).toBe(true);

    const emptyDisambigFlow = compileSymbolicTraceToFlow({
      flowId: "wave14/sort-no-disambig",
      name: "Sort No Disambig",
      environment: env,
      steps: [{ ...stepIdentical, expectedDiff: { ...wmIdentAfter.diffFromPrevious! } }]
    });
    delete (emptyDisambigFlow.steps[0]!.expectedDiff as { targetNodeId?: string }).targetNodeId;
    expect(
      verifyCompiledFlowOffline({ flow: emptyDisambigFlow, recordings: [identicalBefore, identicalAfter], environment: env }).issues.some(
        (i) => i.code === "target_ambiguous"
      )
    ).toBe(true);

    const threeDupView: EnvironmentView = {
      ...identicalBefore,
      nodes: [
        ...identicalBefore.nodes,
        { ref: "sort-2", attributes: { role: "link", label: "Price: Low to High" }, actions: ["click"] }
      ]
    };
    expect(
      verifyCompiledFlowOffline({ flow: compiledOcc, recordings: [threeDupView, identicalAfter], environment: env }).issues.some(
        (i) => i.code === "target_ambiguous"
      )
    ).toBe(true);

    // Case C: Legacy caller WITHOUT beforeViews (matches default-host.ts) still resolves via exact-signature expectedDiff.targetNodeId.
    const compiledLegacy = compileSymbolicTraceToFlow({
      flowId: "wave14/sort-legacy",
      name: "Sort Legacy",
      environment: env,
      steps: [stepIdentical]
    });
    expect(compiledLegacy.steps[0]?.targetDisambiguator).toBeUndefined();
    expect(
      verifyCompiledFlowOffline({ flow: compiledLegacy, recordings: [identicalBefore, identicalAfter], environment: env }).ok
    ).toBe(true);
    const replayLegacyRefs: string[] = [];
    const replayLegacy = await replayCompiledSymbolicFlow({
      flow: compiledLegacy,
      environment: env,
      captureView: () => identicalBefore,
      dispatch: (call) => {
        replayLegacyRefs.push(String(call.params.target));
        return { ok: true, view: identicalAfter };
      }
    });
    expect(replayLegacy.ok).toBe(true);
    expect(replayLegacyRefs).toEqual(["sort-1"]);

    // Case C fail-closed: drifted signature refuses expectedDiff.targetNodeId fallback -> target_ambiguous.
    const driftedBefore: EnvironmentView = {
      ...identicalBefore,
      nodes: [
        ...identicalBefore.nodes,
        { ref: "extra-banner", attributes: { role: "status", label: "Updated notice" } }
      ]
    };
    expect(
      verifyCompiledFlowOffline({ flow: compiledLegacy, recordings: [driftedBefore, identicalAfter], environment: env }).issues.some(
        (i) => i.code === "target_ambiguous"
      )
    ).toBe(true);

    // Case D: End-to-end driver.ts recording with secret/ref sanitization on ancestor attributes.
    const leakedStep: SymbolicRecordedStep = {
      ...stepWithParents,
      targetDisambiguator: {
        ancestorIdentityRecords: [{ attributes: { role: "drawer", ref: "raw-ref-bad", apiToken: "secret-bad" } }]
      }
    };
    const sanitizedFlow = compileSymbolicTraceToFlow({
      flowId: "wave14/sort-sanitized",
      name: "Sort Sanitized",
      environment: env,
      steps: [leakedStep]
    });
    const serialized = JSON.stringify(sanitizedFlow);
    expect(serialized).not.toContain("raw-ref-bad");
    expect(serialized).not.toContain("secret-bad");
  });

  it("extracts SchoolSpring-shaped camelCase metadata (schoolDistrict, postedDate) and achieves on 80 rows with absent postedDate/url", () => {
    const env = buildTestMetaEnv();
    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], env);
    const workingMemory = ingestEnvironmentView({
      environment: env,
      view: { settled: true, nodes: [] },
      lexicon: kb.lexicon,
      viewSequence: 0,
      observedAtMs: 1_000
    });
    const inferenceState = runStratifiedInference({ kb, workingMemory });

    const page1 = Array.from({ length: 40 }, (_, i) => ({
      title: `2027-2028 High School Math Teacher ${String(i + 1)} · Equality Charter School · Bronx, New York`
    }));
    const page2 = Array.from({ length: 40 }, (_, i) => ({
      title: `2027-2028 Specialist Educator ${String(i + 41)} · Harbor Academy · Austin, TX`
    }));

    const goal: ExtractDataGoalSpec = {
      id: "schoolspring-80",
      kind: "extract_data",
      fields: ["title", "schoolDistrict", "location", "postedDate", "url"],
      extraction: { batchLimit: 2 }
    };

    const shaped = extractAndShapeRecords({
      goal,
      payloads: [{ rows: page1, coverage: { more: true } }, { rows: page2, coverage: { more: true } }],
      inferenceState,
      kb
    });

    expect(shaped.filteredRows).toHaveLength(80);
    expect(shaped.rows[0]).toEqual({
      title: "2027-2028 High School Math Teacher 1",
      schoolDistrict: "Equality Charter School",
      location: "Bronx, New York",
      postedDate: null,
      url: null
    });
    expect(shaped.rows[40]).toEqual({
      title: "2027-2028 Specialist Educator 41",
      schoolDistrict: "Harbor Academy",
      location: "Austin, TX",
      postedDate: null,
      url: null
    });

    const evalResult = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: page1, coverage: { more: true } }, { rows: page2, coverage: { more: true } }],
      { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: true }
    );
    expect(evalResult.truth).toBe("true");
    expect(evalResult.details).toContain("Extracted 80 row(s)");
    expect(evalResult.details).toContain("absent optional column(s): postedDate, url");

    // Date prose extraction across relative and calendar formats + false-positive guards.
    const dateGoal: ExtractDataGoalSpec = {
      id: "date-variants",
      kind: "extract_data",
      fields: ["title", "schoolDistrict", "location", "postedDate"],
      extraction: { batchLimit: 1 }
    };
    const dateShaped = extractAndShapeRecords({
      goal: dateGoal,
      payloads: [
        {
          rows: [
            { title: "Math Teacher · Northside District · Denver, CO", meta: "Posted 8 days ago" },
            { title: "Nurse · Mercy Hospital · Boston, MA", meta: "3 hours ago" },
            { title: "Researcher · State University · Ann Arbor, MI", meta: "Yesterday" },
            { title: "Analyst · Civic Agency · Seattle, WA", meta: "Today" },
            { title: "Coordinator · Metro Institution · Chicago, IL", meta: "2026-03-14" },
            { title: "Advisor · Harbor Organization · Miami, FL", meta: "Jan 15, 2026" },
            { title: "Guard Row · Acme District · Austin, TX", meta: "Apply today! Shipping in 2 days" }
          ]
        }
      ],
      inferenceState,
      kb
    });
    expect(dateShaped.rows.map((r) => r.postedDate)).toEqual([
      "8 days ago",
      "3 hours ago",
      "Yesterday",
      "Today",
      "2026-03-14",
      "Jan 15, 2026",
      null
    ]);
    expect(dateShaped.rows.map((r) => r.schoolDistrict)).toEqual([
      "Northside District",
      "Mercy Hospital",
      "State University",
      "Civic Agency",
      "Metro Institution",
      "Harbor Organization",
      "Acme District"
    ]);

    // Natural-language compiled extract goal also achieves with camelCase absent optional fields.
    const v1Kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1], env);
    const compiledGoal = compilePlainEnglishGoal({
      text: "Go through the first 2 pages of results and return a table with columns title, schoolDistrict, location, postedDate, and url.",
      kb: v1Kb
    });
    if (compiledGoal.ok && compiledGoal.goal.kind === "extract_data") {
      expect(
        evaluateGoalSatisfaction(
          compiledGoal.goal,
          inferenceState,
          workingMemory,
          [{ rows: page1 }, { rows: page2 }],
          { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: true }
        ).truth
      ).toBe("true");
    }

    // Strict refutation remains intact for missing required non-optional fields, missing filtered fields, and strict minFieldCoverage.
    const exhausted = { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: false, hasUnreadListOnCurrentView: false };
    expect(
      evaluateGoalSatisfaction(
        { id: "strict-price", kind: "extract_data", fields: ["title", "price", "postedDate"], extraction: { batchLimit: 2 } },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item A" }], coverage: { more: false } }],
        exhausted
      ).truth
    ).toBe("false");
    expect(
      evaluateGoalSatisfaction(
        {
          id: "strict-filter-date",
          kind: "extract_data",
          fields: ["title", "schoolDistrict", "postedDate"],
          filter: { kind: "predicate", field: "postedDate", operator: "eq", value: { kind: "literal", value: "Today" } },
          extraction: { batchLimit: 2 }
        },
        inferenceState,
        workingMemory,
        [{ rows: page1, coverage: { more: false } }],
        exhausted
      ).truth
    ).toBe("false");
    expect(
      evaluateGoalSatisfaction(
        { id: "strict-coverage-date", kind: "extract_data", fields: ["title", "postedDate"], extraction: { batchLimit: 2, minFieldCoverage: 1 } },
        inferenceState,
        workingMemory,
        [{ rows: page1, coverage: { more: false } }],
        exhausted
      ).truth
    ).toBe("false");
  });
});
