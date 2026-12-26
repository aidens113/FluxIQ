import type { ConnectionRule, FactAtom } from "@fluxiq/contracts/connections";
import { isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { automationStudioSecretNamedKey } from "../../loop-limits/index.ts";
import { compareCodeUnits, isSecretAttributeName } from "../knowledge-base/index.ts";

/** Rejection details emitted for a single rule blocked by the observability projection gate. */
export interface ObservabilityRuleRejection {
  readonly ruleId: string;
  readonly hiddenAttributes: readonly string[];
  readonly undeclaredAttributes: readonly string[];
  readonly undeclaredActions: readonly string[];
  readonly secretPatternAttributes: readonly string[];
}

/** Aggregate report describing why candidate rules were accepted or rejected for an environment. */
export interface ObservabilityGapReport {
  readonly environmentId: string;
  readonly candidateRulesChecked: number;
  readonly acceptedRuleCount: number;
  readonly rejectedRuleCount: number;
  readonly hiddenAttributeCounts: Readonly<Record<string, number>>;
  readonly undeclaredAttributeCounts: Readonly<Record<string, number>>;
  readonly undeclaredActionCounts: Readonly<Record<string, number>>;
  readonly secretPatternAttributeCounts: Readonly<Record<string, number>>;
  readonly rejections: readonly ObservabilityRuleRejection[];
}

/** Result returned by `filterRulesByObservabilityGate`. */
export interface ObservabilityGateResult {
  readonly acceptedRules: readonly ConnectionRule[];
  readonly report: ObservabilityGapReport;
}

interface RuleReferences {
  readonly attributes: Set<string>;
  readonly actions: Set<string>;
}

function collectAtomReferences(atom: FactAtom, refs: RuleReferences): void {
  if (atom.predicate === "node_attr" || atom.predicate === "attr_changed") {
    const attrArg = atom.args[1];
    if (attrArg?.kind === "literal" && typeof attrArg.value === "string") {
      refs.attributes.add(attrArg.value);
    }
  } else if (atom.predicate === "offers_action") {
    const actionArg = atom.args[1];
    if (actionArg?.kind === "literal" && typeof actionArg.value === "string") {
      refs.actions.add(actionArg.value);
    }
  }
}

function extractRuleReferences(rule: ConnectionRule): RuleReferences {
  const refs: RuleReferences = {
    attributes: new Set<string>(),
    actions: new Set<string>()
  };

  for (const clause of rule.when) {
    collectAtomReferences(clause.atom, refs);
  }

  if (rule.kind === "fact") {
    collectAtomReferences(rule.assert, refs);
  } else if (rule.kind === "transition") {
    refs.actions.add(rule.do.action);
    for (const expectation of rule.expect) {
      if (expectation.kind === "fact") {
        collectAtomReferences(expectation.atom, refs);
      } else if (expectation.kind === "node_added" && expectation.nodePattern !== undefined) {
        collectAtomReferences(expectation.nodePattern, refs);
      } else if (expectation.kind === "attr_changed") {
        refs.attributes.add(expectation.attribute);
      }
    }
  } else {
    collectAtomReferences(rule.goal, refs);
    for (const clause of rule.verify) {
      collectAtomReferences(clause.atom, refs);
    }
    for (const step of rule.steps) {
      if (step.kind === "subgoal") {
        collectAtomReferences(step.goal, refs);
      } else {
        refs.actions.add(step.action.action);
      }
    }
  }

  return refs;
}

function isSensitiveAttributeName(attribute: string): boolean {
  return isSecretAttributeName(attribute) || automationStudioSecretNamedKey(attribute);
}

function incrementCount(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function toSortedCountRecord(counts: ReadonlyMap<string, number>): Readonly<Record<string, number>> {
  const entries = [...counts.entries()].sort(([left], [right]) => compareCodeUnits(left, right));
  const record: Record<string, number> = {};
  for (const [key, value] of entries) {
    record[key] = value;
  }
  return record;
}

/**
 * Hard observability projection gate for any `Environment`.
 * Rejects any rule referencing undeclared actions, undeclared attributes,
 * hidden/unexposed attributes (`showToModel === false` or `!isAttributeExposedToReasoner`),
 * or secret-pattern attribute names (via Core's `isSecretAttributeName` and
 * `automationStudioSecretNamedKey`), returning accepted rules and a structured gap report.
 */
export function filterRulesByObservabilityGate(
  rules: readonly ConnectionRule[],
  environment: Environment
): ObservabilityGateResult {
  const acceptedRules: ConnectionRule[] = [];
  const rejections: ObservabilityRuleRejection[] = [];
  const hiddenCounts = new Map<string, number>();
  const undeclaredAttrCounts = new Map<string, number>();
  const undeclaredActionCounts = new Map<string, number>();
  const secretCounts = new Map<string, number>();

  for (const rule of rules) {
    const refs = extractRuleReferences(rule);
    const hiddenAttributes: string[] = [];
    const undeclaredAttributes: string[] = [];
    const undeclaredActions: string[] = [];
    const secretPatternAttributes: string[] = [];

    const sortedAttributes = [...refs.attributes].sort(compareCodeUnits);
    for (const attribute of sortedAttributes) {
      if (isSensitiveAttributeName(attribute)) {
        secretPatternAttributes.push(attribute);
        incrementCount(secretCounts, attribute);
      }
      const declaration = Object.hasOwn(environment.attributes, attribute)
        ? environment.attributes[attribute]
        : undefined;
      if (declaration === undefined) {
        undeclaredAttributes.push(attribute);
        incrementCount(undeclaredAttrCounts, attribute);
      } else if (declaration.showToModel === false || !isAttributeExposedToReasoner(declaration)) {
        hiddenAttributes.push(attribute);
        incrementCount(hiddenCounts, attribute);
      }
    }

    const sortedActions = [...refs.actions].sort(compareCodeUnits);
    for (const action of sortedActions) {
      if (!Object.hasOwn(environment.actions, action)) {
        undeclaredActions.push(action);
        incrementCount(undeclaredActionCounts, action);
      }
    }

    const rejected =
      hiddenAttributes.length > 0 ||
      undeclaredAttributes.length > 0 ||
      undeclaredActions.length > 0 ||
      secretPatternAttributes.length > 0;

    if (rejected) {
      rejections.push({
        ruleId: rule.id,
        hiddenAttributes,
        undeclaredAttributes,
        undeclaredActions,
        secretPatternAttributes
      });
    } else {
      acceptedRules.push(rule);
    }
  }

  return {
    acceptedRules,
    report: {
      environmentId: environment.id,
      candidateRulesChecked: rules.length,
      acceptedRuleCount: acceptedRules.length,
      rejectedRuleCount: rejections.length,
      hiddenAttributeCounts: toSortedCountRecord(hiddenCounts),
      undeclaredAttributeCounts: toSortedCountRecord(undeclaredAttrCounts),
      undeclaredActionCounts: toSortedCountRecord(undeclaredActionCounts),
      secretPatternAttributeCounts: toSortedCountRecord(secretCounts),
      rejections
    }
  };
}
