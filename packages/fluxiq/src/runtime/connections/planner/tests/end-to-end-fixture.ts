import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel,
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactTerm,
  KnowledgePack,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { SymbolicFluxNodeTraceRecording } from "../../adapter/index.ts";
import {
  compileSymbolicTraceToFlow,
  createSymbolicStepIdentityRecord,
  verifyCompiledFlowOffline
} from "../../flow-compiler/index.ts";
import type { CompiledSymbolicFlow } from "../../flow-compiler/index.ts";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";

export function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

export function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

export function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

export function clause(factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

export function makeTrans(
  id: string,
  when: readonly ConditionClause[],
  action: string,
  target: FactTerm | undefined,
  safety: ActionSafetyLevel = "read_only",
  opts: { params?: Readonly<Record<string, FactTerm>>; expect?: TransitionRule["expect"]; supportCount?: number } = {}
): TransitionRule {
  return {
    kind: "transition",
    id,
    name: id,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: opts.supportCount ?? 5,
      distinctContextCount: 2,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["iter3-e2e"],
      logicalCounterexampleIds: [],
      source: "iter3-e2e"
    },
    when: [...when],
    do: {
      action,
      ...(target !== undefined ? { target } : {}),
      ...(opts.params !== undefined ? { params: { ...opts.params } } : {})
    },
    expect: opts.expect ? [...opts.expect] : [],
    safety,
    enabled: true
  };
}

export function makePack(rules: readonly ConnectionRule[]): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "iter3.planner.e2e",
    version: "0.1.0",
    name: "Iteration 3 E2E Planner Pack",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [],
    rules: [...rules]
  };
  return { ...payload, digest: computeKnowledgePackDigest(payload) };
}

export function createRichEnv(): Environment {
  return defineEnvironment({
    id: "iter3-rich-env",
    title: "Iteration 3 Rich Neutral Environment",
    runtime: "iter3-rich",
    attributes: {
      role: { weight: 3, compare: "exact" },
      kind: { weight: 2, compare: "exact" },
      label: { weight: 4, compare: "text" },
      text: { weight: 2, compare: "text" },
      itemId: { weight: 3, compare: "exact" },
      status: { state: true },
      value: { state: true },
      options: { weight: 1, compare: "exact" },
      rowCount: { state: true },
      disabled: { state: true, modelFormat: "flag" },
      hidden: { state: true, modelFormat: "flag" }
    },
    identity: { idFrom: ["role", "kind", "label", "itemId"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
    actions: {
      activate: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      type: {
        description: "Type text into an input field.",
        params: z.object({ target: environmentNodeId(), text: z.string() }),
        returns: "view"
      },
      press_key: {
        description: "Press a keyboard key to submit.",
        params: z.object({ key: z.string() }),
        returns: "view"
      },
      select: {
        description: "Select an option label from a choice control.",
        params: z.object({ target: environmentNodeId(), value: z.string() }),
        returns: "view"
      },
      read_list: {
        description: "Read structured records from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "text"],
        explorable: true,
        repeatable: true
      }
    },
    guidance: { instructions: "Operate controls and extract structured multi-column rows." },
    words: { view: "screen", node: "item" }
  });
}

export function makeOfflineVerifier(env: Environment, flowId: string) {
  let compiledFlow: CompiledSymbolicFlow | undefined;
  const verifyOffline = (recordings: readonly SymbolicFluxNodeTraceRecording[]) => {
    const views: EnvironmentView[] = [];
    const dataReturnedByStep: Record<number, JsonValue> = {};
    const steps = recordings.map((rec, idx) => {
      if (rec.stepIndex !== idx) return null;
      if (idx === 0) views.push(rec.beforeView);
      views.push(rec.afterView);
      if (rec.dispatchResult.data !== undefined) {
        dataReturnedByStep[idx] = rec.dispatchResult.data;
      }
      const targetIdentityRecord =
        rec.action.targetNodeId !== undefined && rec.action.targetNodeAttributes !== undefined
          ? createSymbolicStepIdentityRecord(env, {
              ref: "",
              attributes: rec.action.targetNodeAttributes as Record<string, string | number | boolean | string[]>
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
    if (steps.some((step) => step === null)) {
      return { ok: false, reason: "Non-dense recording stepIndex." };
    }
    compiledFlow = compileSymbolicTraceToFlow({
      flowId,
      name: flowId,
      environment: env,
      steps: steps as NonNullable<(typeof steps)[number]>[]
    });
    const verified = verifyCompiledFlowOffline({
      flow: compiledFlow,
      recordings: [
        {
          recordingId: `${flowId}_rec`,
          views,
          ...(Object.keys(dataReturnedByStep).length > 0 ? { dataReturnedByStep } : {})
        }
      ],
      environment: env
    });
    return {
      ok: verified.ok,
      checkedSteps: verified.stepsVerified,
      ...(verified.ok
        ? { summary: `Verified ${String(verified.stepsVerified)} step(s) offline.` }
        : { reason: verified.issues.map((i) => `${i.code}: ${i.message}`).join("; ") })
    };
  };
  return {
    verifyOffline,
    getCompiledFlow: () => compiledFlow
  };
}
