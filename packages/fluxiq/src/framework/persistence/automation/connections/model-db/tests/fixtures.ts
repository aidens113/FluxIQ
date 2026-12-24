import {
  computeKnowledgePackDigest,
  type KnowledgePack
} from "@fluxiq/contracts/connections";

/** Builds a synthetic L2 environment pack sharing `sharedRuleId` and `fact.shared.override`. */
export function makeEnvPack(sharedRuleId: string): KnowledgePack {
  const base: Omit<KnowledgePack, "digest"> = {
    schemaVersion: "1.0.0",
    id: "env.synthetic.pack",
    version: "1.0.0",
    name: "Synthetic Environment Pack",
    layer: "l2_environment",
    environmentId: "env.synthetic",
    facts: [
      {
        id: "fact.shared.override",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "checkout_panel" },
          { kind: "literal", value: "container" }
        ],
        layer: "l2_environment",
        evidenceGrade: "validated",
        source: "env-pack"
      },
      {
        id: "fact.env.relation",
        predicate: "part_of",
        args: [
          { kind: "literal", value: "confirm_button" },
          { kind: "literal", value: "checkout_panel" }
        ],
        layer: "l2_environment",
        evidenceGrade: "validated"
      }
    ],
    lexicon: [
      {
        id: "lex.env.checkout",
        concept: "checkout_panel",
        surfaceForms: ["order summary", "review cart"],
        polarity: "positive",
        partOfSpeech: "phrase",
        layer: "l2_environment",
        evidenceGrade: "validated",
        matchWeight: 0.92
      }
    ],
    rules: [
      {
        kind: "transition",
        id: sharedRuleId,
        name: "Env Shared Transition",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: {
          supportCount: 8,
          distinctContextCount: 3,
          logicalCounterexampleCount: 0,
          environmentFaultCount: 0,
          specificity: 2.5,
          recencyMs: 1735000010000,
          linguisticMatchStrength: 0.9,
          supportIds: ["obs_env_1"],
          logicalCounterexampleIds: []
        },
        when: [
          {
            atom: {
              predicate: "phrase_concept",
              args: [
                { kind: "variable", name: "n" },
                { kind: "literal", value: "checkout_panel" }
              ]
            },
            expectedTruth: "true"
          }
        ],
        do: {
          action: "activate",
          target: { kind: "variable", name: "n" }
        },
        expect: [
          {
            kind: "fact",
            atom: {
              predicate: "panel_state",
              args: [{ kind: "literal", value: "checkout_panel" }]
            },
            truth: "true"
          }
        ],
        safety: "reversible"
      }
    ]
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}

/** Builds a synthetic L2.5 workspace pack overriding `sharedRuleId` and `fact.shared.override`. */
export function makeWorkspacePack(sharedRuleId: string): KnowledgePack {
  const base: Omit<KnowledgePack, "digest"> = {
    schemaVersion: "1.0.0",
    id: "workspace.project.pack",
    version: "0.2.0",
    name: "Workspace Learned Pack",
    layer: "l2_5_workspace",
    environmentId: "env.synthetic",
    facts: [
      {
        id: "fact.shared.override",
        predicate: "is_a",
        args: [
          { kind: "literal", value: "checkout_panel" },
          { kind: "literal", value: "priority_container" }
        ],
        layer: "l2_5_workspace",
        evidenceGrade: "promoted",
        source: "workspace-learning"
      }
    ],
    lexicon: [
      {
        id: "lex.ws.express",
        concept: "checkout_panel",
        surfaceForms: ["instant dispatch"],
        polarity: "positive",
        partOfSpeech: "phrase",
        layer: "l2_5_workspace",
        evidenceGrade: "promoted",
        matchWeight: 0.98
      }
    ],
    rules: [
      {
        kind: "transition",
        id: sharedRuleId,
        name: "Workspace Overridden Transition",
        layer: "l2_5_workspace",
        evidenceGrade: "promoted",
        provenance: {
          supportCount: 20,
          distinctContextCount: 5,
          logicalCounterexampleCount: 0,
          environmentFaultCount: 0,
          specificity: 4,
          recencyMs: 1735000099000,
          linguisticMatchStrength: 1,
          supportIds: ["obs_ws_1"],
          logicalCounterexampleIds: []
        },
        when: [
          {
            atom: {
              predicate: "phrase_concept",
              args: [
                { kind: "variable", name: "n" },
                { kind: "literal", value: "checkout_panel" }
              ]
            },
            expectedTruth: "true"
          }
        ],
        do: {
          action: "activate",
          target: { kind: "variable", name: "n" }
        },
        expect: [],
        safety: "reversible"
      }
    ]
  };
  return { ...base, digest: computeKnowledgePackDigest(base) };
}
