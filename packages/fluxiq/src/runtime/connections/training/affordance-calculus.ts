import type {
  ActionSafetyLevel,
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgeLayer,
  MethodRule,
  MethodStep,
  RuleProvenance,
  TransitionExpectation,
  TransitionRule,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import {
  filterRulesByObservabilityGate,
  type ObservabilityGapReport
} from "./observability-gate.ts";

/** Domain-neutral archetypes recognized by the L1.5 Universal Affordance Calculus. */
export const ENVIRONMENT_ARCHETYPES = [
  "trigger", "text_input", "option_picker", "toggle", "disclosure", "item_collection",
  "item_row", "modal_barrier", "navigation_link", "range_control", "status_indicator",
  "container_region"
] as const;

export type EnvironmentArchetype = (typeof ENVIRONMENT_ARCHETYPES)[number];

/** Domain-neutral abstract affordances compiled onto concrete environment actions. */
export const ABSTRACT_AFFORDANCES = [
  "invoke", "enter_value", "select_option", "flip_state",
  "expand_collapse", "inspect_collection", "dismiss_barrier", "navigate_target"
] as const;

export type AbstractAffordance = (typeof ABSTRACT_AFFORDANCES)[number];

/** Canonical mapping from each abstract affordance to its primary target archetype. */
export const AFFORDANCE_ARCHETYPE_MAP: Readonly<Record<AbstractAffordance, EnvironmentArchetype>> = {
  invoke: "trigger",
  enter_value: "text_input",
  select_option: "option_picker",
  flip_state: "toggle",
  expand_collapse: "disclosure",
  inspect_collection: "item_collection",
  dismiss_barrier: "modal_barrier",
  navigate_target: "navigation_link"
};

type PrimitiveAttributeValue = string | number | boolean;

/** Attribute equality pattern that identifies nodes belonging to an abstract archetype. */
export interface ArchetypeMatcherSpec {
  readonly attribute: string;
  readonly values: readonly PrimitiveAttributeValue[];
}

/** Boolean-like state attribute pair used for disabled, expanded, active, or open checks. */
export interface ArchetypeStateAttributeSpec {
  readonly attribute: string;
  readonly trueValue?: PrimitiveAttributeValue;
  readonly falseValue?: PrimitiveAttributeValue;
}

/** Concrete environment mapping for one abstract archetype. */
export interface ArchetypeLoweringSpec {
  readonly matches: readonly ArchetypeMatcherSpec[];
  readonly disabledState?: ArchetypeStateAttributeSpec;
  readonly activeState?: ArchetypeStateAttributeSpec;
  readonly valueAttribute?: string;
}

/** Concrete environment action lowering for one abstract affordance. */
export interface AffordanceActionLoweringSpec {
  readonly action: string;
  readonly params?: Readonly<Record<string, FactTerm>>;
  readonly submitAction?: string;
  readonly submitParams?: Readonly<Record<string, FactTerm>>;
  readonly dismissTargetArchetype?: EnvironmentArchetype;
  readonly expectedContextField?: string;
}

/** Declarative specification lowering universal L1.5 affordance templates to one `Environment`. */
export interface EnvironmentLoweringSpec {
  readonly ruleIdPrefix?: string;
  readonly layer?: KnowledgeLayer;
  readonly archetypes: Partial<Readonly<Record<EnvironmentArchetype, ArchetypeLoweringSpec>>>;
  readonly affordances: Partial<Readonly<Record<AbstractAffordance, AffordanceActionLoweringSpec>>>;
  readonly globalDisabledAttribute?: ArchetypeStateAttributeSpec;
  readonly provenanceSource?: string;
  readonly nowMs?: number;
}

/** Output of compiling and observability-gating L1.5 affordance templates for an environment. */
export interface AffordanceLoweringResult {
  readonly environmentId: string;
  readonly candidateRules: readonly ConnectionRule[];
  readonly acceptedRules: readonly ConnectionRule[];
  readonly observabilityReport: ObservabilityGapReport;
}

const DEFAULT_PROVENANCE_SOURCE = "fluxiq.uinet.l15";
const STRATUM_BASE_ARCHETYPE = 0;
const STRATUM_STRUCTURAL_STATE = 1;
const STRATUM_VIEW_OBSTRUCTION = 2;
const STRATUM_ACTIONABILITY = 3;

const NODE_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$node", valueType: "nodeId" });
const TARGET_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$target", valueType: "nodeId" });
const BARRIER_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$barrier", valueType: "nodeId" });
const COLLECTION_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$collection", valueType: "nodeId" });
const ROW_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$row", valueType: "nodeId" });
const INPUT_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$input", valueType: "nodeId" });
const SUBMIT_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$submit", valueType: "nodeId" });
const VALUE_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$value", valueType: "string" });
const OPTION_VAR: FactTerm = Object.freeze({ kind: "variable", name: "$option", valueType: "string" });

type EmitCtx = {
  readonly environment: Environment;
  readonly lowering: EnvironmentLoweringSpec;
  readonly prefix: string;
  readonly layer: KnowledgeLayer;
  readonly source: string;
  readonly nowMs: number;
  readonly out: ConnectionRule[];
};

const lit = (value: string | number | boolean | null): FactTerm => ({ kind: "literal", value });
const atom = (predicate: string, ...args: FactTerm[]): FactAtom => ({ predicate, args });
const clause = (factAtom: FactAtom, expectedTruth: TruthValue = "true"): ConditionClause => ({
  atom: factAtom,
  expectedTruth
});

function sanitizeIdPart(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
  return cleaned.length > 0 ? cleaned : "item";
}

function buildProvenance(specificity: number, source: string, nowMs: number): RuleProvenance {
  return {
    supportCount: 1,
    distinctContextCount: 1,
    logicalCounterexampleCount: 0,
    environmentFaultCount: 0,
    specificity,
    recencyMs: nowMs,
    linguisticMatchStrength: 1,
    supportIds: [source],
    logicalCounterexampleIds: [],
    source,
    updatedAtMs: nowMs
  };
}

function resolveFailClosedSafety(environment: Environment, actionName: string): ActionSafetyLevel {
  const decl = Object.hasOwn(environment.actions, actionName) ? environment.actions[actionName] : undefined;
  if (decl === undefined || decl.lasting !== undefined || decl.consequences !== undefined) {
    return "lasting";
  }
  return decl.returns === "data" ? "read_only" : "reversible";
}

function cloneParams(params: Readonly<Record<string, FactTerm>> | undefined): Record<string, FactTerm> | undefined {
  if (params === undefined) return undefined;
  const out: Record<string, FactTerm> = {};
  for (const key of Object.keys(params).sort(compareCodeUnits)) {
    const term = params[key];
    if (term !== undefined) out[key] = term;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function pushFact(
  ctx: EmitCtx,
  id: string,
  name: string,
  description: string,
  stratum: number,
  when: readonly ConditionClause[],
  assertAtom: FactAtom
): FactRule {
  const rule: FactRule = {
    kind: "fact",
    id,
    name,
    description,
    stratum,
    layer: ctx.layer,
    evidenceGrade: "promoted",
    provenance: buildProvenance(when.length, ctx.source, ctx.nowMs),
    when: [...when],
    assert: assertAtom,
    assertTruth: "true",
    enabled: true
  };
  ctx.out.push(rule);
  return rule;
}

function pushTransition(
  ctx: EmitCtx,
  id: string,
  name: string,
  description: string,
  when: readonly ConditionClause[],
  action: string,
  params: Readonly<Record<string, FactTerm>> | undefined,
  expect: readonly TransitionExpectation[]
): TransitionRule {
  const actionParams = cloneParams(params);
  const rule: TransitionRule = {
    kind: "transition",
    id,
    name,
    description,
    layer: ctx.layer,
    evidenceGrade: "promoted",
    provenance: buildProvenance(when.length, ctx.source, ctx.nowMs),
    when: [...when],
    do: {
      action,
      target: TARGET_VAR,
      ...(actionParams !== undefined ? { params: actionParams } : {})
    },
    expect: [...expect],
    safety: resolveFailClosedSafety(ctx.environment, action),
    enabled: true
  };
  ctx.out.push(rule);
  return rule;
}

function emitArchetypeAndStateRules(ctx: EmitCtx): void {
  const { lowering, prefix } = ctx;
  const seenDisabled = new Set<string>();
  const pushDisabled = (spec: ArchetypeStateAttributeSpec, suffix: string): void => {
    const trueValue = spec.trueValue ?? true;
    const key = `${spec.attribute}::${typeof trueValue}:${String(trueValue)}`;
    if (seenDisabled.has(key)) return;
    seenDisabled.add(key);
    pushFact(
      ctx,
      `${prefix}.state.disabled.${suffix}`,
      `Mark control disabled from ${spec.attribute}`,
      `Derives env_control_disabled when ${spec.attribute} equals ${String(trueValue)}.`,
      STRATUM_BASE_ARCHETYPE,
      [clause(atom("node_attr", NODE_VAR, lit(spec.attribute), lit(trueValue)))],
      atom("env_control_disabled", NODE_VAR)
    );
  };

  if (lowering.globalDisabledAttribute !== undefined) {
    pushDisabled(lowering.globalDisabledAttribute, "global");
  }

  for (const archetype of ENVIRONMENT_ARCHETYPES) {
    const spec = lowering.archetypes[archetype];
    if (spec === undefined) continue;
    let matcherIndex = 0;
    for (const matcher of spec.matches) {
      for (const value of matcher.values) {
        pushFact(
          ctx,
          `${prefix}.archetype.${archetype}.${String(matcherIndex)}`,
          `Classify ${archetype} archetype`,
          `Classifies a node as ${archetype} when ${matcher.attribute}=${String(value)}.`,
          STRATUM_BASE_ARCHETYPE,
          [clause(atom("node_attr", NODE_VAR, lit(matcher.attribute), lit(value)))],
          atom("env_archetype", NODE_VAR, lit(archetype))
        );
        matcherIndex += 1;
      }
    }
    if (spec.disabledState !== undefined) {
      pushDisabled(spec.disabledState, sanitizeIdPart(archetype));
    }
  }

  const barrierSpec = lowering.archetypes.modal_barrier;
  if (barrierSpec !== undefined) {
    const when = [clause(atom("env_archetype", BARRIER_VAR, lit("modal_barrier")))];
    if (barrierSpec.activeState !== undefined) {
      when.push(
        clause(atom("node_attr", BARRIER_VAR, lit(barrierSpec.activeState.attribute), lit(barrierSpec.activeState.trueValue ?? true)))
      );
    }
    pushFact(
      ctx,
      `${prefix}.state.barrier_blocking`,
      "Detect blocking modal barrier",
      "Marks an active modal_barrier node as blocking regular affordances.",
      STRATUM_STRUCTURAL_STATE,
      when,
      atom("env_barrier_blocking", BARRIER_VAR)
    );
    pushFact(
      ctx,
      `${prefix}.state.view_obstructed`,
      "Mark view obstructed by modal barrier",
      "Raises view obstruction while any modal barrier is blocking.",
      STRATUM_VIEW_OBSTRUCTION,
      [clause(atom("env_barrier_blocking", BARRIER_VAR))],
      atom("env_view_obstructed", lit("modal_barrier"))
    );
  }

  if (lowering.archetypes.item_collection !== undefined && lowering.archetypes.item_row !== undefined) {
    pushFact(
      ctx,
      `${prefix}.relation.collection_item`,
      "Link item_row to owning item_collection",
      "Relates child item_row nodes to their parent item_collection.",
      STRATUM_STRUCTURAL_STATE,
      [
        clause(atom("env_archetype", COLLECTION_VAR, lit("item_collection"))),
        clause(atom("env_archetype", ROW_VAR, lit("item_row"))),
        clause(atom("child_of", ROW_VAR, COLLECTION_VAR))
      ],
      atom("env_collection_item", COLLECTION_VAR, ROW_VAR)
    );
  }

  const discState = lowering.archetypes.disclosure?.activeState;
  if (discState !== undefined) {
    const expandedVal = discState.trueValue ?? true;
    const collapsedVal = discState.falseValue ?? false;
    pushFact(
      ctx,
      `${prefix}.state.disclosure_collapsed`,
      "Classify collapsed disclosure",
      `Marks a disclosure collapsed when ${discState.attribute}=${String(collapsedVal)}.`,
      STRATUM_STRUCTURAL_STATE,
      [
        clause(atom("env_archetype", NODE_VAR, lit("disclosure"))),
        clause(atom("node_attr", NODE_VAR, lit(discState.attribute), lit(collapsedVal)))
      ],
      atom("env_disclosure_collapsed", NODE_VAR)
    );
    pushFact(
      ctx,
      `${prefix}.state.disclosure_expanded`,
      "Classify expanded disclosure",
      `Marks a disclosure expanded when ${discState.attribute}=${String(expandedVal)}.`,
      STRATUM_STRUCTURAL_STATE,
      [
        clause(atom("env_archetype", NODE_VAR, lit("disclosure"))),
        clause(atom("node_attr", NODE_VAR, lit(discState.attribute), lit(expandedVal)))
      ],
      atom("env_disclosure_expanded", NODE_VAR)
    );
  }
}

function emitAffordanceFacts(
  ctx: EmitCtx,
  affordance: AbstractAffordance,
  archetype: EnvironmentArchetype,
  actionName: string,
  hasBarrier: boolean
): void {
  pushFact(
    ctx,
    `${ctx.prefix}.affordance.${affordance}`,
    `Derive ${affordance} affordance`,
    `Derives ${affordance} for non-disabled ${archetype} nodes offering ${actionName}.`,
    STRATUM_STRUCTURAL_STATE,
    [
      clause(atom("env_archetype", NODE_VAR, lit(archetype))),
      clause(atom("offers_action", NODE_VAR, lit(actionName))),
      clause(atom("env_control_disabled", NODE_VAR), "unknown")
    ],
    atom("env_affordance", NODE_VAR, lit(affordance))
  );
  const actionableWhen = [clause(atom("env_affordance", NODE_VAR, lit(affordance)))];
  if (hasBarrier) {
    actionableWhen.push(
      clause(atom("env_view_obstructed", lit("modal_barrier")), affordance === "dismiss_barrier" ? "true" : "unknown")
    );
  }
  pushFact(
    ctx,
    `${ctx.prefix}.actionable.${affordance}`,
    `Gate ${affordance} actionability`,
    `Marks ${affordance} actionable under K3 barrier obstruction checks.`,
    STRATUM_ACTIONABILITY,
    actionableWhen,
    atom("env_actionable_affordance", NODE_VAR, lit(affordance))
  );
}

function emitDismissBarrier(
  ctx: EmitCtx,
  primaryArchetype: EnvironmentArchetype,
  spec: AffordanceActionLoweringSpec
): void {
  const active = ctx.lowering.archetypes.modal_barrier?.activeState;
  const selfTarget = primaryArchetype === "modal_barrier";
  const barrierRef = selfTarget ? TARGET_VAR : BARRIER_VAR;
  const expect: TransitionExpectation[] =
    active !== undefined
      ? [{ kind: "attr_changed", target: barrierRef, attribute: active.attribute, expectedValue: lit(active.falseValue ?? false) }]
      : [{ kind: "node_removed", target: barrierRef }];
  const when: ConditionClause[] = selfTarget
    ? [
        clause(atom("env_barrier_blocking", TARGET_VAR)),
        clause(atom("offers_action", TARGET_VAR, lit(spec.action))),
        clause(atom("env_control_disabled", TARGET_VAR), "unknown")
      ]
    : [
        clause(atom("env_barrier_blocking", BARRIER_VAR)),
        clause(atom("env_archetype", TARGET_VAR, lit(primaryArchetype))),
        clause(atom("child_of", TARGET_VAR, BARRIER_VAR)),
        clause(atom("offers_action", TARGET_VAR, lit(spec.action))),
        clause(atom("env_control_disabled", TARGET_VAR), "unknown")
      ];
  pushTransition(
    ctx,
    `${ctx.prefix}.transition.dismiss_barrier`,
    selfTarget ? "Dismiss blocking modal barrier" : "Dismiss blocking modal barrier via child control",
    selfTarget ? "Dismisses an active modal barrier directly." : `Dismisses an active modal barrier through a ${primaryArchetype} inside it.`,
    when,
    spec.action,
    spec.params,
    expect
  );
}

function emitBinaryStateTransitionPair(
  ctx: EmitCtx,
  spec: AffordanceActionLoweringSpec,
  baseWhen: readonly ConditionClause[],
  activeState: ArchetypeStateAttributeSpec,
  config: {
    readonly enableId: string;
    readonly disableId: string;
    readonly enableLabel: string;
    readonly disableLabel: string;
    readonly enableGuard?: ConditionClause;
    readonly disableGuard?: ConditionClause;
  }
): void {
  const trueVal = activeState.trueValue ?? true;
  const falseVal = activeState.falseValue ?? false;
  const enableWhen = config.enableGuard !== undefined
    ? [...baseWhen, config.enableGuard]
    : [...baseWhen, clause(atom("node_attr", TARGET_VAR, lit(activeState.attribute), lit(falseVal)))];
  const disableWhen = config.disableGuard !== undefined
    ? [...baseWhen, config.disableGuard]
    : [...baseWhen, clause(atom("node_attr", TARGET_VAR, lit(activeState.attribute), lit(trueVal)))];

  pushTransition(
    ctx,
    config.enableId,
    config.enableLabel,
    `Sets ${activeState.attribute} from ${String(falseVal)} to ${String(trueVal)}.`,
    enableWhen,
    spec.action,
    spec.params,
    [{ kind: "attr_changed", target: TARGET_VAR, attribute: activeState.attribute, expectedValue: lit(trueVal) }]
  );
  pushTransition(
    ctx,
    config.disableId,
    config.disableLabel,
    `Sets ${activeState.attribute} from ${String(trueVal)} to ${String(falseVal)}.`,
    disableWhen,
    spec.action,
    spec.params,
    [{ kind: "attr_changed", target: TARGET_VAR, attribute: activeState.attribute, expectedValue: lit(falseVal) }]
  );
}

function emitEnterAndSubmitMethod(
  ctx: EmitCtx,
  spec: AffordanceActionLoweringSpec,
  params: Readonly<Record<string, FactTerm>>,
  valueTerm: FactTerm,
  barrierClear: readonly ConditionClause[],
  enterRuleId: string,
  invokeRuleId: string | undefined
): void {
  if (spec.submitAction === undefined || ctx.lowering.archetypes.trigger === undefined) return;
  const submitParams = cloneParams(spec.submitParams);
  const steps: MethodStep[] = [
    { kind: "action", action: { action: spec.action, target: INPUT_VAR, params: cloneParams(params) ?? {} }, ruleId: enterRuleId },
    {
      kind: "action",
      action: { action: spec.submitAction, target: SUBMIT_VAR, ...(submitParams !== undefined ? { params: submitParams } : {}) },
      ...(invokeRuleId !== undefined ? { ruleId: invokeRuleId } : {})
    }
  ];
  const when: ConditionClause[] = [
    clause(atom("env_archetype", INPUT_VAR, lit("text_input"))),
    clause(atom("offers_action", INPUT_VAR, lit(spec.action))),
    clause(atom("env_control_disabled", INPUT_VAR), "unknown"),
    clause(atom("env_archetype", SUBMIT_VAR, lit("trigger"))),
    clause(atom("offers_action", SUBMIT_VAR, lit(spec.submitAction))),
    clause(atom("env_control_disabled", SUBMIT_VAR), "unknown"),
    ...barrierClear
  ];
  const methodRule: MethodRule = {
    kind: "method",
    id: `${ctx.prefix}.method.enter_and_submit`,
    name: "Enter value and submit via trigger",
    description: "Enters a value into a text_input and submits using an enabled trigger.",
    layer: ctx.layer,
    evidenceGrade: "promoted",
    provenance: buildProvenance(when.length, ctx.source, ctx.nowMs),
    goal: atom("env_value_submitted", INPUT_VAR, valueTerm),
    when,
    steps,
    verify: spec.expectedContextField !== undefined ? [clause(atom("view_context", lit(spec.expectedContextField), VALUE_VAR))] : [],
    lineage: {
      derivedFromRules: invokeRuleId !== undefined ? [enterRuleId, invokeRuleId] : [enterRuleId],
      derivedFromObservationIds: [],
      createdAtMs: ctx.nowMs
    },
    enabled: true
  };
  ctx.out.push(methodRule);
}

function defaultExpectation(
  returnsData: boolean,
  expectedContextField: string | undefined,
  dataVar = "$data"
): TransitionExpectation[] {
  if (returnsData) return [{ kind: "data_returned", valueVar: dataVar }];
  if (expectedContextField !== undefined) return [{ kind: "context_changed", field: expectedContextField }];
  return [];
}

function emitTransitionTemplates(ctx: EmitCtx): void {
  const { environment, lowering, prefix } = ctx;
  const hasBarrier = lowering.archetypes.modal_barrier !== undefined;
  const barrierClear = hasBarrier ? [clause(atom("env_view_obstructed", lit("modal_barrier")), "unknown")] : [];
  let invokeRuleId: string | undefined;

  for (const affordance of ABSTRACT_AFFORDANCES) {
    const spec = lowering.affordances[affordance];
    if (spec === undefined) continue;
    const primaryArchetype =
      affordance === "dismiss_barrier"
        ? spec.dismissTargetArchetype ?? (lowering.archetypes.trigger !== undefined ? "trigger" : "modal_barrier")
        : AFFORDANCE_ARCHETYPE_MAP[affordance];
    const archetypeSpec = lowering.archetypes[primaryArchetype];
    if (archetypeSpec === undefined) continue;

    emitAffordanceFacts(ctx, affordance, primaryArchetype, spec.action, hasBarrier);
    const returnsData = Object.hasOwn(environment.actions, spec.action) && environment.actions[spec.action]?.returns === "data";
    const baseWhen: ConditionClause[] = [
      clause(atom("env_archetype", TARGET_VAR, lit(primaryArchetype))),
      clause(atom("offers_action", TARGET_VAR, lit(spec.action))),
      clause(atom("env_control_disabled", TARGET_VAR), "unknown"),
      ...barrierClear
    ];

    if (affordance === "dismiss_barrier") {
      emitDismissBarrier(ctx, primaryArchetype, spec);
      continue;
    }
    if (affordance === "invoke") {
      invokeRuleId = `${prefix}.transition.invoke`;
      pushTransition(ctx, invokeRuleId, "Invoke trigger control", "Invokes an enabled trigger when unobstructed.", baseWhen, spec.action, spec.params, defaultExpectation(returnsData, spec.expectedContextField));
      continue;
    }
    if (affordance === "enter_value") {
      const enterRuleId = `${prefix}.transition.enter_value`;
      const params = spec.params ?? { value: VALUE_VAR };
      const valueTerm = params.value ?? Object.values(params).find((term) => term.kind === "variable") ?? VALUE_VAR;
      const expect: TransitionExpectation[] =
        archetypeSpec.valueAttribute !== undefined
          ? [{ kind: "attr_changed", target: TARGET_VAR, attribute: archetypeSpec.valueAttribute, expectedValue: valueTerm }]
          : defaultExpectation(returnsData, undefined);
      pushTransition(ctx, enterRuleId, "Enter value into text_input", "Enters a symbolic value into an enabled text_input.", baseWhen, spec.action, params, expect);
      emitEnterAndSubmitMethod(ctx, spec, params, valueTerm, barrierClear, enterRuleId, invokeRuleId);
      continue;
    }
    if (affordance === "select_option") {
      const targetAttr = archetypeSpec.valueAttribute ?? archetypeSpec.activeState?.attribute;
      const expect: TransitionExpectation[] =
        targetAttr !== undefined
          ? [{ kind: "attr_changed", target: TARGET_VAR, attribute: targetAttr }]
          : defaultExpectation(returnsData, undefined);
      pushTransition(ctx, `${prefix}.transition.select_option`, "Select option in option_picker", "Selects an option from an enabled option_picker.", baseWhen, spec.action, spec.params ?? { value: OPTION_VAR }, expect);
      continue;
    }
    if (affordance === "flip_state") {
      if (archetypeSpec.activeState !== undefined) {
        emitBinaryStateTransitionPair(ctx, spec, baseWhen, archetypeSpec.activeState, {
          enableId: `${prefix}.transition.flip_state.enable`,
          disableId: `${prefix}.transition.flip_state.disable`,
          enableLabel: "Enable toggle control",
          disableLabel: "Disable toggle control"
        });
      } else {
        pushTransition(ctx, `${prefix}.transition.flip_state`, "Flip toggle control", "Flips an enabled toggle control.", baseWhen, spec.action, spec.params, []);
      }
      continue;
    }
    if (affordance === "expand_collapse") {
      if (archetypeSpec.activeState !== undefined) {
        emitBinaryStateTransitionPair(ctx, spec, baseWhen, archetypeSpec.activeState, {
          enableId: `${prefix}.transition.expand_disclosure`,
          disableId: `${prefix}.transition.collapse_disclosure`,
          enableLabel: "Expand collapsed disclosure",
          disableLabel: "Collapse expanded disclosure",
          enableGuard: clause(atom("env_disclosure_collapsed", TARGET_VAR)),
          disableGuard: clause(atom("env_disclosure_expanded", TARGET_VAR))
        });
      } else {
        pushTransition(ctx, `${prefix}.transition.expand_collapse`, "Toggle disclosure control", "Expands or collapses an enabled disclosure control.", baseWhen, spec.action, spec.params, []);
      }
      continue;
    }
    if (affordance === "inspect_collection") {
      pushTransition(ctx, `${prefix}.transition.inspect_collection`, "Inspect item_collection", "Reads entries inside an enabled item_collection.", baseWhen, spec.action, spec.params, defaultExpectation(returnsData, undefined, "$items"));
      continue;
    }
    pushTransition(ctx, `${prefix}.transition.navigate_target`, "Navigate via navigation_link", "Navigates through an enabled navigation_link when unobstructed.", baseWhen, spec.action, spec.params, defaultExpectation(returnsData, spec.expectedContextField));
  }
}

/**
 * Deterministically compiles universal L1.5 affordance calculus rules (stratified fact rules,
 * K3-guarded transition rules, and enter-and-submit method rules) for one `Environment`,
 * preserving fail-closed `lasting` safety and filtering every candidate through
 * `filterRulesByObservabilityGate`.
 */
export function lowerAffordanceTemplatesToEnvironment(
  lowering: EnvironmentLoweringSpec,
  environment: Environment
): AffordanceLoweringResult {
  const ctx: EmitCtx = {
    environment,
    lowering,
    prefix: lowering.ruleIdPrefix ?? `l2.${sanitizeIdPart(environment.id)}.uinet`,
    layer: lowering.layer ?? "l2_environment",
    source: lowering.provenanceSource ?? DEFAULT_PROVENANCE_SOURCE,
    nowMs: lowering.nowMs ?? 0,
    out: []
  };
  emitArchetypeAndStateRules(ctx);
  emitTransitionTemplates(ctx);
  const gated = filterRulesByObservabilityGate(ctx.out, environment);
  return {
    environmentId: environment.id,
    candidateRules: ctx.out,
    acceptedRules: gated.acceptedRules,
    observabilityReport: gated.report
  };
}
