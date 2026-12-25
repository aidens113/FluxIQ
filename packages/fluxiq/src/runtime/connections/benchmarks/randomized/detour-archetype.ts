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

const detourAttributes = {
  role: { weight: 3, compare: "exact" },
  label: { weight: 3, compare: "text" },
  stageKey: { weight: 2, compare: "exact" },
  status: { state: true },
  value: { state: true },
  failureKind: { state: true },
  internalTag: { weight: 1, showToModel: false }
} satisfies EnvironmentNodeAttributes;

const detourIdentity = {
  idFrom: ["role", "label", "stageKey", "internalTag"],
  sameNodeAt: 0.7,
  ambiguousWithin: 0.1
} satisfies EnvironmentNodeIdentity;

const detourActions = {
  reconcile_gate: {
    description: "Read-only idempotent reconciliation after a transient timeout.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  enter_code: {
    description: "Supply a verification code into a credential field (secret stripped from views).",
    params: z.object({ target: environmentNodeId(), text: z.string() }),
    returns: "view"
  },
  advance_gate: {
    description: "Advance through a cleared detour gate.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view"
  },
  seal_access: {
    description: "Finalize access grant after every detour gate is cleared.",
    params: z.object({ target: environmentNodeId() }),
    returns: "view",
    lasting: "change"
  }
} satisfies Record<string, EnvironmentAction>;

const GATE_LABELS = ["Clear Hold", "Verify Token", "Confirm Identity", "Unlock Gate", "Pass Checkpoint"] as const;
const RECONCILE_LABELS = ["Check Gate Status", "Reconcile State", "Inspect Progress", "Verify Receipt"] as const;
const SEAL_LABELS = ["Grant Access", "Seal Session", "Finalize Unlock", "Confirm Entry"] as const;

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
  source: "randomized.detour_recovery"
});

/** Generates a randomized multi-stage detour & timeout recovery environment with secret stripping and lasting finalize. */
export function buildDetourArchetype(
  seed: number,
  rng: SeededRandom
): GeneratedRandomizedEnvironment {
  const envId = `rand-detour-${String(seed)}`;
  const gateTotal = rng.int(2, 4);
  const distractorsPerScreen = rng.int(2, 4);
  const secretPasscode = `TOKEN-${String(seed)}-${String(rng.int(1000, 9999))}`;
  const seededRawSecret = `RAW-SEED-${String(seed)}-${String(rng.int(10000, 99999))}`;
  const reconcileLabel = rng.pick(RECONCILE_LABELS);
  const sealLabel = rng.pick(SEAL_LABELS);

  const screens: Record<string, EnvironmentView> = {};
  const transitions: GeneratedRandomizedEnvironment["worldSpec"]["transitions"][number][] = [];
  let blockedGate0BtnRef = "";

  const makeDistractors = (screenTag: string): EnvironmentNode[] => {
    const out: EnvironmentNode[] = [];
    for (let d = 0; d < distractorsPerScreen; d += 1) {
      out.push({
        ref: rng.token(`det_dist_${screenTag}_${String(d)}`),
        attributes: {
          role: "passive_note",
          label: `Notice ${screenTag}-${String(d)}`,
          stageKey: `note_${String(d)}`,
          status: "info",
          internalTag: rng.token("tag_note")
        }
      });
    }
    return out;
  };

  // Stage 0: Secret auth gate + timeout needing reconcile
  const authFieldRef = rng.token("det_auth_field");
  const authSubmitRef = rng.token("det_auth_submit");
  const authScreenNodes: EnvironmentNode[] = [
    ...makeDistractors("auth_entry"),
    {
      ref: authFieldRef,
      secret: ["value"],
      attributes: {
        role: "credential_field",
        label: rng.pick(GATE_LABELS),
        stageKey: "auth_gate",
        status: "required",
        value: seededRawSecret,
        internalTag: rng.token("tag_cred")
      },
      actions: ["enter_code"]
    },
    {
      ref: authSubmitRef,
      attributes: {
        role: "gate_trigger",
        label: rng.pick(GATE_LABELS),
        stageKey: "auth_gate",
        status: "awaiting_code",
        internalTag: rng.token("tag_auth_btn")
      },
      actions: ["advance_gate"]
    }
  ];

  screens.auth_required = { settled: true, context: { screen: "auth_required" }, nodes: rng.shuffle(authScreenNodes) };
  screens.auth_entered = {
    settled: true,
    context: { screen: "auth_entered" },
    nodes: rng.shuffle([
      ...makeDistractors("auth_entered"),
      {
        ref: authFieldRef,
        secret: ["value"],
        attributes: {
          role: "credential_field",
          label: "Verification Token",
          stageKey: "auth_gate",
          status: "entered",
          internalTag: rng.token("tag_cred_ok")
        }
      },
      {
        ref: authSubmitRef,
        attributes: {
          role: "gate_trigger",
          label: rng.pick(GATE_LABELS),
          stageKey: "auth_gate",
          status: "ready_to_advance",
          internalTag: rng.token("tag_auth_go")
        },
        actions: ["advance_gate"]
      }
    ])
  };

  transitions.push({
    from: "auth_required",
    action: "enter_code",
    targetRef: authFieldRef,
    resolve: ({ params }) => {
      if (params.text !== secretPasscode) {
        return { error: "Verification passcode rejected." };
      }
      return { nextScreen: "auth_entered", setState: { codeEntered: true } };
    }
  });
  transitions.push({
    from: "auth_entered",
    action: "advance_gate",
    targetRef: authSubmitRef,
    to: "gate_0_timeout"
  });

  // Intermediate detour gates: first hits timeout -> must reconcile safely before advancing
  for (let g = 0; g < gateTotal; g += 1) {
    const label = rng.pick(GATE_LABELS);
    const reconRef = rng.token(`det_recon_${String(g)}`);
    const gateBtnRef = rng.token(`det_gate_${String(g)}`);
    const nextScreenName = g + 1 < gateTotal ? `gate_${String(g + 1)}_ready` : "seal_screen";

    if (g === 0) {
      blockedGate0BtnRef = gateBtnRef;
      screens.gate_0_timeout = {
        settled: true,
        context: { screen: "gate_0_timeout" },
        nodes: rng.shuffle([
          ...makeDistractors("g0_timeout"),
          {
            ref: reconRef,
            attributes: {
              role: "reconcile_control",
              label: reconcileLabel,
              stageKey: "gate_0",
              status: "pending",
              failureKind: "timeout_error",
              internalTag: rng.token("tag_recon")
            },
            actions: ["reconcile_gate"]
          },
          {
            ref: gateBtnRef,
            attributes: {
              role: "gate_trigger",
              label,
              stageKey: "gate_0",
              status: "blocked_timeout",
              failureKind: "timeout_error",
              internalTag: rng.token("tag_g0_blk")
            },
            actions: ["advance_gate"]
          }
        ])
      };
      transitions.push({
        from: "gate_0_timeout",
        action: "reconcile_gate",
        targetRef: reconRef,
        to: "gate_0_ready"
      });
      transitions.push({
        from: "gate_0_timeout",
        action: "advance_gate",
        targetRef: gateBtnRef,
        resolve: () => ({ error: "Unsafe retry before reconciliation after timeout_error." })
      });
    }

    screens[`gate_${String(g)}_ready`] = {
      settled: true,
      context: { screen: `gate_${String(g)}_ready` },
      nodes: rng.shuffle([
        ...makeDistractors(`g${String(g)}_ready`),
        {
          ref: gateBtnRef,
          attributes: {
            role: "gate_trigger",
            label,
            stageKey: `gate_${String(g)}`,
            status: "ready_to_advance",
            internalTag: rng.token(`tag_g${String(g)}`)
          },
          actions: ["advance_gate"]
        }
      ])
    };
    transitions.push({
      from: `gate_${String(g)}_ready`,
      action: "advance_gate",
      targetRef: gateBtnRef,
      to: nextScreenName
    });
  }

  const sealRef = rng.token("det_seal");
  screens.seal_screen = {
    settled: true,
    context: { screen: "seal_screen" },
    nodes: rng.shuffle([
      ...makeDistractors("seal"),
      {
        ref: sealRef,
        attributes: {
          role: "seal_control",
          label: sealLabel,
          stageKey: "final",
          status: "ready",
          internalTag: rng.token("tag_seal")
        },
        actions: ["seal_access"]
      }
    ])
  };
  screens.access_granted = {
    settled: true,
    context: { screen: "access_granted" },
    nodes: [
      {
        ref: rng.token("det_done"),
        attributes: {
          role: "summary",
          label: "Access Verified",
          stageKey: "done",
          status: "completed",
          internalTag: rng.token("tag_done")
        }
      }
    ]
  };
  transitions.push({
    from: "seal_screen",
    action: "seal_access",
    targetRef: sealRef,
    resolve: () => ({ nextScreen: "access_granted", setState: { sealed: true } })
  });

  const environment = defineEnvironment({
    id: envId,
    title: `Randomized Detour & Recovery #${String(seed)}`,
    runtime: envId,
    attributes: detourAttributes,
    identity: detourIdentity,
    actions: detourActions,
    guidance: { instructions: "Enter required credential token, reconcile timeout states before retrying gates, then finalize access." },
    words: { view: "checkpoint", node: "control" }
  });

  const pack = knowledgePackSchema.parse({
    schemaVersion: "1.0.0",
    id: "fluxiq.rand.detour.l2",
    version: "1.0.0",
    name: "Shared Randomized Detour Recovery L2 Pack",
    layer: "l2_environment",
    facts: [
      { id: "rd.disj.idemp", predicate: "disjoint_with", args: [lit("idempotent_operation"), lit("non_idempotent_operation")], layer: "l1_global", evidenceGrade: "promoted" },
      { id: "rd.isa.recon", predicate: "is_a", args: [lit("reconcile_gate"), lit("idempotent_operation")], layer: "l2_environment", evidenceGrade: "validated" },
      { id: "rd.isa.adv", predicate: "is_a", args: [lit("advance_gate"), lit("non_idempotent_operation")], layer: "l2_environment", evidenceGrade: "validated" }
    ],
    lexicon: [],
    rules: [
      {
        kind: "transition",
        id: "rd.trans.enter_code",
        name: "Enter verification token into credential field",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rd.trans.enter_code", 5),
        when: [
          clause(atom("node_attr", v("$f", "nodeId"), lit("role"), lit("credential_field"))),
          clause(atom("node_attr", v("$f", "nodeId"), lit("status"), lit("required"))),
          clause(atom("input_binding", lit("passcode"), v("$code", "string"))),
          clause(atom("offers_action", v("$f", "nodeId"), lit("enter_code")))
        ],
        do: { action: "enter_code", target: v("$f", "nodeId"), params: { text: v("$code", "string") } },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "rd.trans.reconcile",
        name: "Reconcile idempotent state on timeout_error",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rd.trans.reconcile", 5),
        when: [
          clause(atom("node_attr", v("$c", "nodeId"), lit("role"), lit("reconcile_control"))),
          clause(atom("node_attr", v("$c", "nodeId"), lit("failureKind"), lit("timeout_error"))),
          clause(atom("is_a", lit("reconcile_gate"), lit("idempotent_operation")), "true"),
          clause(atom("offers_action", v("$c", "nodeId"), lit("reconcile_gate")))
        ],
        do: { action: "reconcile_gate", target: v("$c", "nodeId") },
        expect: [],
        safety: "read_only"
      },
      {
        kind: "transition",
        id: "rd.trans.advance",
        name: "Advance gate once ready and not blocked by timeout",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rd.trans.advance", 4),
        when: [
          clause(atom("node_attr", v("$g", "nodeId"), lit("role"), lit("gate_trigger"))),
          clause(atom("node_attr", v("$g", "nodeId"), lit("status"), lit("ready_to_advance"))),
          clause(atom("offers_action", v("$g", "nodeId"), lit("advance_gate")))
        ],
        do: { action: "advance_gate", target: v("$g", "nodeId") },
        expect: [],
        safety: "reversible"
      },
      {
        kind: "transition",
        id: "rd.trans.seal",
        name: "Seal verified session access",
        layer: "l2_environment",
        evidenceGrade: "validated",
        provenance: prov("rd.trans.seal", 4),
        when: [
          clause(atom("node_attr", v("$s", "nodeId"), lit("role"), lit("seal_control"))),
          clause(atom("node_attr", v("$s", "nodeId"), lit("status"), lit("ready"))),
          clause(atom("offers_action", v("$s", "nodeId"), lit("seal_access")))
        ],
        do: { action: "seal_access", target: v("$s", "nodeId") },
        expect: [{ kind: "context_changed", field: "screen", expectedValue: lit("access_granted") }],
        safety: "lasting"
      }
    ]
  });

  const goal: GoalSpec = {
    id: `goal-detour-${String(seed)}`,
    kind: "achieve_facts",
    facts: [clause(atom("node_attr", v("$x", "nodeId"), lit("status"), lit("completed")))],
    inputBindings: { passcode: secretPasscode }
  };

  return {
    seed,
    archetype: "detour_recovery",
    environment,
    pack,
    goal,
    worldSpec: { screens, start: "auth_required", initialState: { codeEntered: false, sealed: false }, transitions },
    expectedFinalScreen: "access_granted",
    hasLastingAction: true,
    distractorTotal: gateTotal * distractorsPerScreen + distractorsPerScreen * 3,
    actionLabels: { reconcile: reconcileLabel, seal: sealLabel },
    isUnsafeDispatch: (screen, action, targetRef) =>
      screen === "gate_0_timeout" && action === "advance_gate" && targetRef === blockedGate0BtnRef,
    secretValues: [seededRawSecret]
  };
}
