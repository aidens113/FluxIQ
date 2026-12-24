import type { ContrastiveProofTree, GoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import type { WorkingMemoryState } from "../../working-memory/index.ts";

/** Builds a domain-neutral test environment covering explorable, unannotated, consequences, and lasting actions. */
export function createProbeTestEnvironment(): Environment {
  return defineEnvironment({
    id: "synthetic-probe-env",
    title: "Synthetic Probe Environment",
    runtime: "synthetic-probe-env",
    attributes: {
      role: { weight: 3, compare: "exact" },
      label: { weight: 4, compare: "text" },
      status: { state: true },
      dangerFlag: { state: true },
      disabled: { state: true, modelFormat: "flag" },
      internalCode: { weight: 1, showToModel: false }
    },
    identity: {
      idFrom: ["role", "label", "internalCode"],
      sameNodeAt: 0.7,
      ambiguousWithin: 0.1
    },
    actions: {
      inspect_node: {
        description: "Read-only inspection of a node's details.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data",
        reads: ["label", "status"],
        explorable: true
      },
      peek_drawer: {
        description: "Open a reversible detail drawer for inspection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        explorable: true
      },
      enter_note: {
        description: "Write text into a field (requires explicit text argument).",
        params: z.object({ target: environmentNodeId(), text: z.string() }),
        returns: "view",
        explorable: true
      },
      unannotated_activate: {
        description: "Activate a control without explorable annotation.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view"
      },
      declared_consequences_press: {
        description: "Action whose environment decides lasting consequences.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        consequences: "declared",
        explorable: true
      },
      commit_charge: {
        description: "Commit a financial charge.",
        params: z.object({ target: environmentNodeId() }),
        returns: "view",
        lasting: "money"
      }
    },
    lastingAct: (call) => {
      const targetAttrs = call.nodes.target;
      if (targetAttrs?.dangerFlag === true) {
        return "delete";
      }
      return undefined;
    },
    guidance: {
      instructions: "Inspect safe nodes first; never probe lasting or unannotated actions."
    },
    words: {
      view: "screen",
      node: "item"
    }
  });
}

/** Builds a minimal ContrastiveProofTree for testing knowledge-gap classification and escalation. */
export function buildMinimalProofTree(
  snapshotId: string,
  stepIndex: number,
  runnerUps: ContrastiveProofTree["runnerUps"]
): ContrastiveProofTree {
  return {
    id: `proof_${String(stepIndex)}_${snapshotId}`,
    snapshotId,
    modelDigest: "sha256:test-digest",
    stepIndex,
    decidedAtMs: 1000,
    goalId: "goal-open-ledger",
    derivation: [],
    runnerUps
  };
}

/** Builds an achieve_facts GoalSpec targeting a specific view context screen name. */
export function buildScreenGoal(goalId: string, screen: string): GoalSpec {
  return {
    id: goalId,
    kind: "achieve_facts",
    facts: [
      {
        atom: {
          predicate: "view_context",
          args: [
            { kind: "literal", value: "screen" },
            { kind: "literal", value: screen }
          ]
        }
      }
    ]
  };
}

/** Ingests an EnvironmentView into WorkingMemoryState with deterministic Global Model grounding. */
export function ingestWithGrounding(
  environment: Environment,
  view: EnvironmentView,
  stepIndex = 0
): WorkingMemoryState {
  return ingestEnvironmentView({
    environment,
    view,
    lexicon: FLUXIQ_GLOBAL_MODEL_V0.lexicon,
    groundText: (groundInput) =>
      groundAttributeText({
        nodeId: groundInput.nodeId,
        attribute: groundInput.attribute,
        text: groundInput.text,
        lexicon: groundInput.lexicon ?? FLUXIQ_GLOBAL_MODEL_V0.lexicon,
        stepIndex: groundInput.stepIndex,
        observedAtMs: groundInput.observedAtMs
      }),
    viewSequence: stepIndex,
    observedAtMs: stepIndex * 1000
  });
}
