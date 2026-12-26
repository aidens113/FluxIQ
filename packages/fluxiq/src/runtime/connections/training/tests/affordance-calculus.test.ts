import type { ConnectionRule, FactTerm } from "@fluxiq/contracts/connections";
import { defineEnvironment, environmentNodeId, z } from "@fluxiq/contracts/environment-nodes";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";
import { groundAttributeText } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase, verifyKnowledgeBase } from "../../knowledge-base/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";
import {
  ABSTRACT_AFFORDANCES,
  AFFORDANCE_ARCHETYPE_MAP,
  ENVIRONMENT_ARCHETYPES,
  filterRulesByObservabilityGate,
  lowerAffordanceTemplatesToEnvironment,
  type EnvironmentLoweringSpec
} from "../index.ts";

function buildDesktopFileManagerEnvironment(): Environment {
  return defineEnvironment({
    id: "desktop-file-manager",
    title: "Desktop File Manager",
    runtime: "desktop-shell",
    attributes: {
      kind: { weight: 1, showToModel: true },
      label: { weight: 1, showToModel: true },
      value: { weight: 0, showToModel: true, state: true },
      disabled: { weight: 0, showToModel: true, state: true },
      expanded: { weight: 0, showToModel: true, state: true },
      selected: { weight: 0, showToModel: true, state: "chosen" },
      open: { weight: 0, showToModel: true, state: true },
      internal_handle: { weight: 0, showToModel: false },
      api_token: { weight: 0, showToModel: true },
      password: { weight: 0, showToModel: true }
    },
    identity: {
      idFrom: ["kind", "label"]
    },
    actions: {
      press: {
        description: "Activate a control.",
        params: z.object({ target: environmentNodeId() })
      },
      type_text: {
        description: "Enter text into a field.",
        params: z.object({ target: environmentNodeId(), text: z.string() })
      },
      choose: {
        description: "Select an option.",
        params: z.object({ target: environmentNodeId(), option: z.string() })
      },
      toggle_flag: {
        description: "Toggle a boolean state.",
        params: z.object({ target: environmentNodeId() })
      },
      read_list: {
        description: "Read entries from a collection.",
        params: z.object({ target: environmentNodeId() }),
        returns: "data"
      },
      dismiss: {
        description: "Close a blocking dialog.",
        params: z.object({ target: environmentNodeId() })
      },
      delete_forever: {
        description: "Permanently delete selected entry.",
        params: z.object({ target: environmentNodeId() }),
        lasting: "delete"
      },
      run_command: {
        description: "Invoke action whose lasting effect is declared per call.",
        params: z.object({ target: environmentNodeId() }),
        consequences: "declared"
      }
    },
    guidance: {
      instructions: "Manage files and folders inside the desktop workspace."
    }
  });
}

function buildDesktopLoweringSpec(): EnvironmentLoweringSpec {
  return {
    globalDisabledAttribute: { attribute: "disabled", trueValue: true, falseValue: false },
    archetypes: {
      trigger: { matches: [{ attribute: "kind", values: ["button"] }] },
      text_input: { matches: [{ attribute: "kind", values: ["input"] }], valueAttribute: "value" },
      option_picker: { matches: [{ attribute: "kind", values: ["picker"] }], valueAttribute: "value" },
      toggle: {
        matches: [{ attribute: "kind", values: ["switch"] }],
        activeState: { attribute: "selected", trueValue: true, falseValue: false }
      },
      disclosure: {
        matches: [{ attribute: "kind", values: ["folder_header"] }],
        activeState: { attribute: "expanded", trueValue: true, falseValue: false }
      },
      item_collection: { matches: [{ attribute: "kind", values: ["file_list"] }] },
      item_row: { matches: [{ attribute: "kind", values: ["file_row"] }] },
      modal_barrier: {
        matches: [{ attribute: "kind", values: ["modal_dialog"] }],
        activeState: { attribute: "open", trueValue: true, falseValue: false }
      },
      navigation_link: { matches: [{ attribute: "kind", values: ["sidebar_link"] }] },
      range_control: { matches: [{ attribute: "kind", values: ["slider"] }], valueAttribute: "value" },
      status_indicator: { matches: [{ attribute: "kind", values: ["status_badge"] }] },
      container_region: { matches: [{ attribute: "kind", values: ["pane"] }] }
    },
    affordances: {
      invoke: { action: "press", expectedContextField: "screen" },
      enter_value: {
        action: "type_text",
        params: { text: { kind: "variable", name: "$query", valueType: "string" } },
        submitAction: "press",
        expectedContextField: "screen"
      },
      select_option: {
        action: "choose",
        params: { option: { kind: "variable", name: "$option", valueType: "string" } }
      },
      flip_state: { action: "toggle_flag" },
      expand_collapse: { action: "press" },
      inspect_collection: { action: "read_list" },
      dismiss_barrier: { action: "dismiss", dismissTargetArchetype: "trigger" },
      navigate_target: { action: "press", expectedContextField: "directory" }
    }
  };
}

function hasDerivedFact(
  facts: readonly { readonly predicate: string; readonly args: readonly FactTerm[]; readonly truth: string }[],
  predicate: string,
  expectedArgs: readonly FactTerm[],
  expectedTruth = "true"
): boolean {
  return facts.some(
    (fact) =>
      fact.predicate === predicate &&
      fact.truth === expectedTruth &&
      fact.args.length === expectedArgs.length &&
      fact.args.every((arg, index) => {
        const expected = expectedArgs[index];
        if (expected === undefined || arg.kind !== expected.kind) return false;
        if (arg.kind === "nodeId" && expected.kind === "nodeId") return arg.nodeId === expected.nodeId;
        if (arg.kind === "literal" && expected.kind === "literal") return arg.value === expected.value;
        return false;
      })
  );
}

describe("observability-gate", () => {
  it("rejects undeclared actions, undeclared attributes, showToModel=false, and secret-pattern attributes", () => {
    const env = buildDesktopFileManagerEnvironment();
    const baseProvenance = {
      supportCount: 1,
      distinctContextCount: 1,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: 1,
      recencyMs: 0,
      linguisticMatchStrength: 1,
      supportIds: ["test"],
      logicalCounterexampleIds: []
    };

    const rules: ConnectionRule[] = [
      {
        kind: "fact",
        id: "r.ok",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "promoted",
        provenance: baseProvenance,
        when: [
          {
            atom: {
              predicate: "node_attr",
              args: [
                { kind: "variable", name: "$n", valueType: "nodeId" },
                { kind: "literal", value: "kind" },
                { kind: "literal", value: "button" }
              ]
            }
          }
        ],
        assert: {
          predicate: "env_archetype",
          args: [
            { kind: "variable", name: "$n", valueType: "nodeId" },
            { kind: "literal", value: "trigger" }
          ]
        }
      },
      {
        kind: "transition",
        id: "r.bad_action",
        layer: "l2_environment",
        evidenceGrade: "hypothesis",
        provenance: baseProvenance,
        when: [
          {
            atom: {
              predicate: "offers_action",
              args: [
                { kind: "variable", name: "$n", valueType: "nodeId" },
                { kind: "literal", value: "nonexistent_action" }
              ]
            }
          }
        ],
        do: { action: "nonexistent_action", target: { kind: "variable", name: "$n", valueType: "nodeId" } },
        expect: [],
        safety: "lasting"
      },
      {
        kind: "fact",
        id: "r.hidden_attr",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "hypothesis",
        provenance: baseProvenance,
        when: [
          {
            atom: {
              predicate: "node_attr",
              args: [
                { kind: "variable", name: "$n", valueType: "nodeId" },
                { kind: "literal", value: "internal_handle" },
                { kind: "literal", value: "x" }
              ]
            }
          }
        ],
        assert: { predicate: "flagged", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }] }
      },
      {
        kind: "fact",
        id: "r.undeclared_attr",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "hypothesis",
        provenance: baseProvenance,
        when: [
          {
            atom: {
              predicate: "node_attr",
              args: [
                { kind: "variable", name: "$n", valueType: "nodeId" },
                { kind: "literal", value: "ghost_attr" },
                { kind: "literal", value: true }
              ]
            }
          }
        ],
        assert: { predicate: "flagged", args: [{ kind: "variable", name: "$n", valueType: "nodeId" }] }
      },
      {
        kind: "transition",
        id: "r.secret_attrs",
        layer: "l2_environment",
        evidenceGrade: "hypothesis",
        provenance: baseProvenance,
        when: [
          {
            atom: {
              predicate: "node_attr",
              args: [
                { kind: "variable", name: "$n", valueType: "nodeId" },
                { kind: "literal", value: "api_token" },
                { kind: "literal", value: "abc" }
              ]
            }
          }
        ],
        do: { action: "press", target: { kind: "variable", name: "$n", valueType: "nodeId" } },
        expect: [
          {
            kind: "attr_changed",
            target: { kind: "variable", name: "$n", valueType: "nodeId" },
            attribute: "password"
          }
        ],
        safety: "reversible"
      }
    ];

    const gated = filterRulesByObservabilityGate(rules, env);
    expect(gated.acceptedRules.map((rule) => rule.id)).toEqual(["r.ok"]);
    expect(gated.report.candidateRulesChecked).toBe(5);
    expect(gated.report.acceptedRuleCount).toBe(1);
    expect(gated.report.rejectedRuleCount).toBe(4);
    expect(gated.report.undeclaredActionCounts).toEqual({ nonexistent_action: 1 });
    expect(gated.report.hiddenAttributeCounts).toEqual({ internal_handle: 1 });
    expect(gated.report.undeclaredAttributeCounts).toEqual({ ghost_attr: 1 });
    expect(gated.report.secretPatternAttributeCounts).toEqual({ api_token: 1, password: 1 });
  });
});

describe("affordance-calculus (L1.5 UI-Net)", () => {
  it("exposes 12 domain-neutral archetypes and 8 abstract affordances", () => {
    expect(ENVIRONMENT_ARCHETYPES).toHaveLength(12);
    expect(ABSTRACT_AFFORDANCES).toHaveLength(8);
    for (const affordance of ABSTRACT_AFFORDANCES) {
      expect(ENVIRONMENT_ARCHETYPES).toContain(AFFORDANCE_ARCHETYPE_MAP[affordance]);
    }
  });

  it("compiles stratified, conflict-free L1.5 rules passing static verification and K3 barrier blocking", () => {
    const env = buildDesktopFileManagerEnvironment();
    const lowered = lowerAffordanceTemplatesToEnvironment(buildDesktopLoweringSpec(), env);

    expect(lowered.observabilityReport.rejectedRuleCount).toBe(0);
    expect(lowered.acceptedRules.length).toBe(lowered.candidateRules.length);

    const pack = {
      schemaVersion: "1.0.0",
      id: "test.desktop.uinet",
      version: "0.1.0",
      name: "Desktop UI-Net Test Pack",
      layer: "l2_environment" as const,
      environmentId: env.id,
      facts: [],
      lexicon: [],
      rules: [...lowered.acceptedRules]
    };

    const verification = verifyKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env, {
      rejectShadowedRules: true
    });
    expect(verification.ok).toBe(true);
    expect(verification.issues).toEqual([]);

    const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0, pack], env);

    const obstructedView: EnvironmentView = {
      settled: true,
      nodes: [
        { ref: "btn-save", attributes: { kind: "button", label: "Save" }, actions: ["press"] },
        { ref: "btn-disabled", attributes: { kind: "button", label: "Export", disabled: true }, actions: ["press"] },
        {
          ref: "dlg-confirm",
          attributes: { kind: "modal_dialog", label: "Confirm", open: true },
          children: [
            { ref: "dlg-close", attributes: { kind: "button", label: "Cancel" }, actions: ["dismiss"] }
          ]
        },
        {
          ref: "list-files",
          attributes: { kind: "file_list", label: "Workspace" },
          actions: ["read_list"],
          children: [{ ref: "row-1", attributes: { kind: "file_row", label: "notes.txt" } }]
        }
      ]
    };

    const wmObstructed = ingestEnvironmentView({
      environment: env,
      view: obstructedView,
      lexicon: [],
      groundText: (input) =>
        groundAttributeText({
          nodeId: input.nodeId,
          attribute: input.attribute,
          text: input.text,
          lexicon: [],
          stepIndex: input.stepIndex,
          observedAtMs: input.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: 0
    });

    const saveId = [...wmObstructed.nodes.keys()].find((id) => wmObstructed.resolveRef(id) === "btn-save") ?? "";
    const disabledId = [...wmObstructed.nodes.keys()].find((id) => wmObstructed.resolveRef(id) === "btn-disabled") ?? "";
    const closeId = [...wmObstructed.nodes.keys()].find((id) => wmObstructed.resolveRef(id) === "dlg-close") ?? "";
    const listId = [...wmObstructed.nodes.keys()].find((id) => wmObstructed.resolveRef(id) === "list-files") ?? "";
    const rowId = [...wmObstructed.nodes.keys()].find((id) => wmObstructed.resolveRef(id) === "row-1") ?? "";

    const inferredObstructed = runStratifiedInference({ kb, workingMemory: wmObstructed });

    expect(
      hasDerivedFact(inferredObstructed.derivedFacts, "env_view_obstructed", [
        { kind: "literal", value: "modal_barrier" }
      ])
    ).toBe(true);
    expect(
      hasDerivedFact(inferredObstructed.derivedFacts, "env_actionable_affordance", [
        { kind: "nodeId", nodeId: closeId },
        { kind: "literal", value: "dismiss_barrier" }
      ])
    ).toBe(true);
    expect(
      hasDerivedFact(inferredObstructed.derivedFacts, "env_actionable_affordance", [
        { kind: "nodeId", nodeId: saveId },
        { kind: "literal", value: "invoke" }
      ])
    ).toBe(false);
    expect(
      hasDerivedFact(inferredObstructed.derivedFacts, "env_control_disabled", [
        { kind: "nodeId", nodeId: disabledId }
      ])
    ).toBe(true);
    expect(
      hasDerivedFact(inferredObstructed.derivedFacts, "env_collection_item", [
        { kind: "nodeId", nodeId: listId },
        { kind: "nodeId", nodeId: rowId }
      ])
    ).toBe(true);
  });

  it("preserves fail-closed lasting safety and rejects hidden mapped attributes via the gate", () => {
    const env = buildDesktopFileManagerEnvironment();
    const lowered = lowerAffordanceTemplatesToEnvironment(
      {
        archetypes: {
          trigger: { matches: [{ attribute: "kind", values: ["button"] }] },
          toggle: {
            matches: [{ attribute: "kind", values: ["switch"] }],
            activeState: { attribute: "internal_handle", trueValue: "on", falseValue: "off" }
          }
        },
        affordances: {
          invoke: { action: "delete_forever" },
          flip_state: { action: "run_command" }
        }
      },
      env
    );

    const invokeRule = lowered.acceptedRules.find((rule) => rule.id.endsWith(".transition.invoke"));
    expect(invokeRule?.kind).toBe("transition");
    if (invokeRule?.kind === "transition") {
      expect(invokeRule.safety).toBe("lasting");
    }

    // Hidden activeState on toggle causes its flip_state transition rules to be blocked by the gate.
    expect(lowered.observabilityReport.hiddenAttributeCounts.internal_handle).toBeGreaterThan(0);
    expect(
      lowered.acceptedRules.some((rule) => rule.id.includes("transition.flip_state"))
    ).toBe(false);
  });
});
