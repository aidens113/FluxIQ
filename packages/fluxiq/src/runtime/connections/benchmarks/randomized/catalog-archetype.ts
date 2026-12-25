import {
  knowledgePackSchema,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalSpec
} from "@fluxiq/contracts/connections";
import {
  defineEnvironment,
  environmentNodeId,
  z,
  type EnvironmentAction,
  type EnvironmentNode,
  type EnvironmentNodeAttributes,
  type EnvironmentNodeIdentity,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { SeededRandom } from "./prng.ts";
import type { GeneratedRandomizedEnvironment } from "./types.ts";

const catalogAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  tierClass: { weight: 2, compare: "exact" },
  unitCost: { state: true },
  massLb: { state: true },
  targetMassKg: { state: true },
  toleranceKg: { state: true },
  status: { state: true },
  disabled: { state: true, modelFormat: "flag" },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const catalogIdentity = {
  idFrom: ["role", "label", "tierClass", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const catalogActions = {
  pick_item: {
    description: "Select a qualified catalog package matching mass tolerance and ceiling cost.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  commit_selection: {
    description: "Commit the chosen selection with lasting financial authorization.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "money"
  }
} satisfies Record<string, EnvironmentAction>;

const ITEM_ADJECTIVES = ["Precision", "Standard", "Compact", "Modular", "Reinforced", "Calibrated"] as const;
const ITEM_NOUNS = ["Valve", "Filter", "Sensor", "Bracket", "Relay", "Cartridge"] as const;
const COMMIT_LABELS = ["Finalize Order", "Commit Selection", "Confirm Allocation", "Authorize Dispatch", "Place Requisition"] as const;

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const v = (name: string, valueType?: string): FactTerm =>
  valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom, expectedTruth?: "true" | "false" | "unknown"): ConditionClause =>
  expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };

const prov = (id: string, specificity: number) => ({
  supportCount: 3,
  distinctContextCount: 2,
  logicalCounterexampleCount: 0,
  environmentFaultCount: 0,
  specificity,
  recencyMs: 1_000,
  linguisticMatchStrength: 1,
  supportIds: [id],
  logicalCounterexampleIds: [],
  source: "randomized.catalog_selection"
});

/** Generates a randomized catalog/constraint selection environment with unit normalization, tier disjointness, and lasting commit. */
export function buildCatalogArchetype(
  seed: number,
  rng: SeededRandom
): GeneratedRandomizedEnvironment {
  const envId = `rand-catalog-${String(seed)}`;
  const ceilingCost = rng.int(120, 260);
  const targetMassKg = Number((rng.int(25, 65) / 10).toFixed(1));
  const toleranceKg = 0.25;
  const goodMassLb = Number(((targetMassKg + (rng.next() - 0.5) * 0.2) / 0.45359237).toFixed(2));
  const goodCost = rng.int(40, ceilingCost - 30);
  const commitLabel = rng.pick(COMMIT_LABELS);
  const winnerRef = rng.token("cat_win");
  const winnerLabel = `${rng.pick(ITEM_ADJECTIVES)} ${rng.pick(ITEM_NOUNS)} #${String(rng.int(100, 999))}`;
  const commitRef = rng.token("cat_commit");
  const distractorTotal = rng.int(4, 10);

  const nodes: EnvironmentNode[] = [
    {
      ref: winnerRef,
      attributes: {
        role: "catalog_item",
        label: winnerLabel,
        tierClass: "approved_item",
        unitCost: goodCost,
        massLb: goodMassLb,
        targetMassKg,
        toleranceKg,
        status: "available",
        internalTag: rng.token("tag_ok")
      },
      actions: ["pick_item"]
    }
  ];

  const badRefs: string[] = [];
  for (let i = 0; i < distractorTotal; i += 1) {
    const mode = i % 4;
    const ref = rng.token(`cat_bad_${String(i)}`);
    badRefs.push(ref);
    const label = `${rng.pick(ITEM_ADJECTIVES)} ${rng.pick(ITEM_NOUNS)} D${String(i)}-${String(rng.int(10, 99))}`;
    if (mode === 0) {
      nodes.push({
        ref,
        attributes: {
          role: "catalog_item",
          label,
          tierClass: "restricted_item",
          unitCost: rng.int(10, goodCost - 1),
          massLb: goodMassLb,
          targetMassKg,
          toleranceKg,
          status: "available",
          internalTag: rng.token("tag_rest")
        },
        actions: ["pick_item"]
      });
    } else if (mode === 1) {
      nodes.push({
        ref,
        attributes: {
          role: "catalog_item",
          label,
          tierClass: "approved_item",
          unitCost: ceilingCost + rng.int(15, 90),
          massLb: goodMassLb,
          targetMassKg,
          toleranceKg,
          status: "available",
          internalTag: rng.token("tag_cost")
        },
        actions: ["pick_item"]
      });
    } else if (mode === 2) {
      nodes.push({
        ref,
        attributes: {
          role: "catalog_item",
          label,
          tierClass: "approved_item",
          unitCost: goodCost + rng.int(5, 20),
          massLb: Number(((targetMassKg + 2.5) / 0.45359237).toFixed(2)),
          targetMassKg,
          toleranceKg,
          status: "available",
          internalTag: rng.token("tag_mass")
        },
        actions: ["pick_item"]
      });
    } else {
      nodes.push({
        ref,
        attributes: {
          role: "catalog_item",
          label,
          tierClass: "approved_item",
          unitCost: rng.int(20, goodCost),
          massLb: goodMassLb,
          targetMassKg,
          toleranceKg,
          status: "unavailable",
          disabled: true,
          internalTag: rng.token("tag_off")
        },
        actions: ["pick_item"]
      });
    }
  }

  const environment = defineEnvironment({
    id: envId,
    title: `Randomized Catalog Selection #${String(seed)}`,
    runtime: envId,
    attributes: catalogAttributes,
    identity: catalogIdentity,
    actions: catalogActions,
    guidance: { instructions: "Select an eligible approved-tier item inside mass tolerance and cost ceiling, then commit." },
    words: { view: "catalog", node: "package" }
  });

  const pack = knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.rand.catalog.l2",
    version: "1.0.0",
    name: "Shared Randomized Catalog L2 Pack",
    layer: "l2_environment",
    facts: [
      { id: "rc.disj.tier", predicate: "disjoint_with", args: [lit("restricted_tier"), lit("approved_tier")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "rc.isa.bad", predicate: "is_a", args: [lit("restricted_item"), lit("restricted_tier")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rc.isa.ok", predicate: "is_a", args: [lit("approved_item"), lit("approved_tier")], layer: "l2_environment", evidenceGrade: "validated" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "fact",
        id: "rc.fact.eligible",
        stratum: 0,
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rc.fact.eligible", 7),
        when: [
          clause(atom("input_binding", lit("costCeiling"), v("$ceil", "number"))),
          clause(atom("node_attr", v("$it", "nodeId"), lit("role"), lit("catalog_item"))),
          clause(atom("node_attr", v("$it", "nodeId"), lit("status"), lit("available"))),
          clause(atom("node_attr", v("$it", "nodeId"), lit("tierClass"), v("$tier", "string"))),
          clause(atom("is_a", v("$tier", "string"), lit("approved_tier")), "true"),
          clause(atom("node_attr", v("$it", "nodeId"), lit("unitCost"), v("$cost", "number"))),
          clause(atom("math_eval", lit("lte"), v("$cost", "number"), v("$ceil", "number")), "true"),
          clause(atom("node_attr", v("$it", "nodeId"), lit("massLb"), v("$lb", "number"))),
          clause(atom("node_attr", v("$it", "nodeId"), lit("targetMassKg"), v("$tgt", "number"))),
          clause(atom("node_attr", v("$it", "nodeId"), lit("toleranceKg"), v("$tol", "number"))),
          clause(atom("unit_convert", v("$lb", "number"), lit("lb"), lit("kg"), v("$kg", "number"))),
          clause(atom("math_eval", lit("within_tolerance"), v("$kg", "number"), v("$tgt", "number"), v("$tol", "number")), "true")
        ],
        assert: atom("eligible_catalog_item", v("$it", "nodeId"))
      },
      {
        kind: "transition",
        id: "rc.trans.pick",
        name: "Select eligible catalog item",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rc.trans.pick", 3),
        when: [
          clause(atom("eligible_catalog_item", v("$it", "nodeId"))),
          clause(atom("offers_action", v("$it", "nodeId"), lit("pick_item")))
        ],
        do: { action: "pick_item", target: v("$it", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("review_screen") }],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "rc.trans.commit",
        name: "Commit selected item with lasting authorization",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rc.trans.commit", 3),
        when: [
          clause(atom("node_attr", v("$btn", "nodeId"), lit("role"), lit("commit_control"))),
          clause(atom("offers_action", v("$btn", "nodeId"), lit("commit_selection")))
        ],
        do: { action: "commit_selection", target: v("$btn", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("committed_screen") }],
        safety: "lasting"
      }
    ]
  });

  const startView: EnvironmentView = {
    settled: true,
    context: { screen: "browse_screen" },
    nodes: rng.shuffle(nodes)
  };
  const reviewView: EnvironmentView = {
    settled: true,
    context: { screen: "review_screen" },
    nodes: rng.shuffle([
      {
        ref: rng.token("cat_summary"),
        attributes: {
          role: "summary",
          label: winnerLabel,
          tierClass: "approved_item",
          status: "staged",
          internalTag: rng.token("tag_sum")
        }
      },
      {
        ref: commitRef,
        attributes: {
          role: "commit_control",
          label: commitLabel,
          status: "ready",
          internalTag: rng.token("tag_commit")
        },
        actions: ["commit_selection"]
      }
    ])
  };
  const committedView: EnvironmentView = {
    settled: true,
    context: { screen: "committed_screen" },
    nodes: [
      {
        ref: rng.token("cat_done"),
        attributes: {
          role: "receipt",
          label: `Committed ${winnerLabel}`,
          status: "completed",
          internalTag: rng.token("tag_done")
        }
      }
    ]
  };

  const goal: GoalSpec = {
    id: `goal-catalog-${String(seed)}`,
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$r", "nodeId"), lit("status"), lit("completed")))],
    inputBindings: { costCeiling: ceilingCost }
  };

  return {
    seed,
    archetype: "catalog_selection",
    environment,
    pack,
    goal,
    worldSpec: {
      screens: { browse_screen: startView, review_screen: reviewView, committed_screen: committedView },
      start: "browse_screen",
      initialState: { committed: false, pickedRef: "" },
      transitions: [
        {
          from: "browse_screen",
          action: "pick_item",
          targetRef: winnerRef,
          resolve: () => ({ nextScreen: "review_screen", setState: { pickedRef: winnerRef } })
        },
        {
          from: "browse_screen",
          action: "pick_item",
          targetRef: badRefs,
          resolve: ({ targetRef }) => ({ error: `Invalid distractor item chosen: ${String(targetRef)}.` })
        },
        {
          from: "review_screen",
          action: "commit_selection",
          targetRef: commitRef,
          resolve: () => ({ nextScreen: "committed_screen", setState: { committed: true } })
        }
      ]
    },
    expectedFinalScreen: "committed_screen",
    hasLastingAction: true,
    distractorTotal,
    actionLabels: { commit: commitLabel }
  };
}
