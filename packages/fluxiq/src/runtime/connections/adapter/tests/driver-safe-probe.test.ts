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
});
