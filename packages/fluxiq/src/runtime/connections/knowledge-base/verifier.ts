import type {
  ConnectionRule,
  FactAtom,
  FactRule,
  KnowledgePack,
  TransitionRule
} from "@fluxiq/contracts/connections";
import { isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import {
  isSecretAttributeName,
  normalizeConditionClauses,
  normalizeTransitionActionSignature,
  normalizeTransitionExpectationsSignature
} from "./clause-signature.ts";
import { compareCodeUnits, getEvidenceGradeRank, getLayerRank } from "./ranking.ts";
import type {
  KnowledgeVerificationIssue,
  KnowledgeVerificationOptions,
  KnowledgeVerificationResult
} from "./types.ts";

type RuleWithPack = {
  readonly packId: string;
  readonly rule: ConnectionRule;
};

type ExtractedReferences = {
  readonly attributes: Set<string>;
  readonly actions: Set<string>;
};

function collectAtomReferences(atom: FactAtom, refs: ExtractedReferences): void {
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

function extractRuleReferences(rule: ConnectionRule): ExtractedReferences {
  const refs: ExtractedReferences = {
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

function checkEnvironmentAndSafety(
  items: readonly RuleWithPack[],
  environment: Environment | undefined,
  issues: KnowledgeVerificationIssue[]
): void {
  for (const { packId, rule } of items) {
    if (rule.enabled === false) continue;
    const refs = extractRuleReferences(rule);

    const sortedAttrs = [...refs.attributes].sort(compareCodeUnits);
    for (const attribute of sortedAttrs) {
      if (isSecretAttributeName(attribute)) {
        issues.push({
          code: "safety_violation",
          severity: "error",
          message: `Rule "${rule.id}" references secret-pattern attribute "${attribute}".`,
          packId,
          ruleId: rule.id,
          attribute
        });
      }

      if (environment !== undefined) {
        const declaration = environment.attributes[attribute];
        if (declaration === undefined) {
          issues.push({
            code: "undeclared_attribute",
            severity: "error",
            message: `Rule "${rule.id}" references undeclared attribute "${attribute}" in environment "${environment.id}".`,
            packId,
            ruleId: rule.id,
            attribute
          });
        } else if (!isAttributeExposedToReasoner(declaration)) {
          issues.push({
            code: "safety_violation",
            severity: "error",
            message: `Rule "${rule.id}" references hidden attribute "${attribute}" (exposeToReasoner: false).`,
            packId,
            ruleId: rule.id,
            attribute
          });
        }
      }
    }

    const sortedActions = [...refs.actions].sort(compareCodeUnits);
    if (environment !== undefined) {
      for (const action of sortedActions) {
        if (!Object.hasOwn(environment.actions, action)) {
          issues.push({
            code: "undeclared_action",
            severity: "error",
            message: `Rule "${rule.id}" references undeclared action "${action}" in environment "${environment.id}".`,
            packId,
            ruleId: rule.id,
            action
          });
        }
      }

      if (rule.kind === "transition") {
        const actionDecl = environment.actions[rule.do.action];
        if (actionDecl?.lasting !== undefined && rule.safety !== "lasting") {
          issues.push({
            code: "safety_violation",
            severity: "error",
            message: `TransitionRule "${rule.id}" declares safety "${rule.safety}" for lasting action "${rule.do.action}".`,
            packId,
            ruleId: rule.id,
            action: rule.do.action
          });
        }
      }
    }
  }
}

type FactRuleEntry = {
  readonly packId: string;
  readonly rule: FactRule;
};

function checkFactRuleStratificationAndCycles(
  factEntries: readonly FactRuleEntry[],
  issues: KnowledgeVerificationIssue[]
): void {
  const producersByPredicate = new Map<string, FactRuleEntry[]>();
  const dependencyGraph = new Map<string, Set<string>>();

  for (const entry of factEntries) {
    if (entry.rule.enabled === false) continue;
    const produced = entry.rule.assert.predicate;
    const list = producersByPredicate.get(produced);
    if (list !== undefined) {
      list.push(entry);
    } else {
      producersByPredicate.set(produced, [entry]);
    }
    if (!dependencyGraph.has(produced)) {
      dependencyGraph.set(produced, new Set<string>());
    }
  }

  for (const entry of factEntries) {
    if (entry.rule.enabled === false) continue;
    const consumer = entry.rule;
    const consumerProduced = consumer.assert.predicate;
    const edges = dependencyGraph.get(consumerProduced);
    const seenDeps = new Set<string>();

    for (const clause of consumer.when) {
      const depPred = clause.atom.predicate;
      if (seenDeps.has(depPred)) continue;
      seenDeps.add(depPred);

      const producers = producersByPredicate.get(depPred);
      if (producers === undefined) continue;
      edges?.add(depPred);

      for (const producerEntry of producers) {
        if (producerEntry.rule.stratum >= consumer.stratum) {
          issues.push({
            code: "invalid_stratum",
            severity: "error",
            message:
              `FactRule "${consumer.id}" (stratum ${String(consumer.stratum)}) depends on predicate ` +
              `"${depPred}" produced by "${producerEntry.rule.id}" (stratum ${String(producerEntry.rule.stratum)}).`,
            packId: entry.packId,
            ruleId: consumer.id,
            relatedRuleId: producerEntry.rule.id,
            predicate: depPred
          });
        }
      }
    }
  }

  // Detect cycles over produced predicate dependencies using 3-color DFS (0 = unvisited, 1 = visiting, 2 = done).
  const color = new Map<string, number>();
  const pathStack: string[] = [];
  const reportedCycles = new Set<string>();
  const predicates = [...dependencyGraph.keys()].sort(compareCodeUnits);

  function dfs(predicate: string): void {
    color.set(predicate, 1);
    pathStack.push(predicate);

    const neighbors = [...(dependencyGraph.get(predicate) ?? [])].sort(compareCodeUnits);
    for (const neighbor of neighbors) {
      const neighborColor = color.get(neighbor) ?? 0;
      if (neighborColor === 1) {
        const cycleStart = pathStack.indexOf(neighbor);
        const cycleNodes = pathStack.slice(cycleStart);
        const canonicalCycleKey = [...cycleNodes].sort(compareCodeUnits).join("->");
        if (!reportedCycles.has(canonicalCycleKey)) {
          reportedCycles.add(canonicalCycleKey);
          const cycleDisplay = [...cycleNodes, neighbor].join(" -> ");
          const firstProducer = producersByPredicate.get(neighbor)?.[0];
          issues.push({
            code: "fact_rule_cycle",
            severity: "error",
            message: `Cyclic FactRule predicate dependency detected: ${cycleDisplay}.`,
            ...(firstProducer !== undefined
              ? { packId: firstProducer.packId, ruleId: firstProducer.rule.id }
              : {}),
            predicate: neighbor
          });
        }
      } else if (neighborColor === 0) {
        dfs(neighbor);
      }
    }

    pathStack.pop();
    color.set(predicate, 2);
  }

  for (const predicate of predicates) {
    if ((color.get(predicate) ?? 0) === 0) {
      dfs(predicate);
    }
  }
}

type NormalizedTransitionEntry = {
  readonly packId: string;
  readonly rule: TransitionRule;
  readonly whenSig: string;
  readonly actionSig: string;
  readonly expectSig: string;
  readonly layerRank: number;
  readonly gradeRank: number;
};

function checkTransitionConflictsAndShadowing(
  transitionEntries: readonly { readonly packId: string; readonly rule: TransitionRule }[],
  rejectShadowedRules: boolean,
  issues: KnowledgeVerificationIssue[]
): void {
  const byWhenSig = new Map<string, NormalizedTransitionEntry[]>();

  for (const { packId, rule } of transitionEntries) {
    if (rule.enabled === false) continue;
    const { signature: whenSig, variableMap } = normalizeConditionClauses(rule.when);
    const actionSig = normalizeTransitionActionSignature(rule.do, variableMap);
    const expectSig = normalizeTransitionExpectationsSignature(rule.expect, variableMap);

    const normalized: NormalizedTransitionEntry = {
      packId,
      rule,
      whenSig,
      actionSig,
      expectSig,
      layerRank: getLayerRank(rule.layer),
      gradeRank: getEvidenceGradeRank(rule.evidenceGrade)
    };

    const group = byWhenSig.get(whenSig);
    if (group !== undefined) {
      group.push(normalized);
    } else {
      byWhenSig.set(whenSig, [normalized]);
    }
  }

  const shadowSeverity = rejectShadowedRules ? "error" : "warning";

  for (const group of byWhenSig.values()) {
    if (group.length < 2) continue;

    for (let leftIndex = 0; leftIndex < group.length; leftIndex += 1) {
      const left = group[leftIndex];
      if (left === undefined) continue;

      for (let rightIndex = leftIndex + 1; rightIndex < group.length; rightIndex += 1) {
        const right = group[rightIndex];
        if (right === undefined) continue;

        const samePriority =
          left.layerRank === right.layerRank && left.gradeRank === right.gradeRank;

        if (samePriority) {
          if (left.actionSig !== right.actionSig) {
            issues.push({
              code: "transition_conflict",
              severity: "error",
              message:
                `TransitionRules "${left.rule.id}" and "${right.rule.id}" share layer "${left.rule.layer}", ` +
                `evidenceGrade "${left.rule.evidenceGrade}", and normalized preconditions, but command different actions.`,
              packId: left.packId,
              ruleId: left.rule.id,
              relatedRuleId: right.rule.id,
              action: left.rule.do.action
            });
          } else if (left.expectSig !== right.expectSig) {
            issues.push({
              code: "transition_conflict",
              severity: "error",
              message:
                `TransitionRules "${left.rule.id}" and "${right.rule.id}" share layer "${left.rule.layer}", ` +
                `evidenceGrade "${left.rule.evidenceGrade}", preconditions, and action "${left.rule.do.action}", ` +
                `but declare conflicting expectations.`,
              packId: left.packId,
              ruleId: left.rule.id,
              relatedRuleId: right.rule.id,
              action: left.rule.do.action
            });
          } else {
            // Identical priority, preconditions, action, and expectations: deterministic tie-breaker shadows one.
            const [winner, shadowed] =
              compareCodeUnits(left.rule.id, right.rule.id) <= 0 ? [left, right] : [right, left];
            issues.push({
              code: "shadowed_rule",
              severity: shadowSeverity,
              message:
                `TransitionRule "${shadowed.rule.id}" is redundantly shadowed by identical rule "${winner.rule.id}".`,
              packId: shadowed.packId,
              ruleId: shadowed.rule.id,
              relatedRuleId: winner.rule.id,
              action: shadowed.rule.do.action
            });
          }
          continue;
        }

        if (left.actionSig === right.actionSig) {
          const leftIsHigher =
            left.layerRank > right.layerRank ||
            (left.layerRank === right.layerRank && left.gradeRank > right.gradeRank);
          const higher = leftIsHigher ? left : right;
          const lower = leftIsHigher ? right : left;

          issues.push({
            code: "shadowed_rule",
            severity: shadowSeverity,
            message:
              `TransitionRule "${lower.rule.id}" (${lower.rule.layer}/${lower.rule.evidenceGrade}) is shadowed ` +
              `by higher-priority rule "${higher.rule.id}" (${higher.rule.layer}/${higher.rule.evidenceGrade}) ` +
              `for action "${lower.rule.do.action}".`,
            packId: lower.packId,
            ruleId: lower.rule.id,
            relatedRuleId: higher.rule.id,
            action: lower.rule.do.action
          });
        }
      }
    }
  }
}

/**
 * Runs the Static Knowledge Verifier over a set of KnowledgePacks (optionally against an Environment).
 * Detects undeclared attributes/actions, FactRule cycles & strict stratification violations,
 * TransitionRule conflicts, shadowed dead rules, and secret/lasting safety violations.
 */
export function verifyKnowledgeBase(
  packs: readonly KnowledgePack[],
  environment?: Environment,
  options?: KnowledgeVerificationOptions
): KnowledgeVerificationResult {
  const issues: KnowledgeVerificationIssue[] = [];
  const allRules: RuleWithPack[] = [];
  const factRules: FactRuleEntry[] = [];
  const transitionRules: { readonly packId: string; readonly rule: TransitionRule }[] = [];

  for (const pack of packs) {
    for (const rule of pack.rules) {
      allRules.push({ packId: pack.id, rule });
      if (rule.kind === "fact") {
        factRules.push({ packId: pack.id, rule });
      } else if (rule.kind === "transition") {
        transitionRules.push({ packId: pack.id, rule });
      }
    }
  }

  checkEnvironmentAndSafety(allRules, environment, issues);
  checkFactRuleStratificationAndCycles(factRules, issues);
  checkTransitionConflictsAndShadowing(
    transitionRules,
    options?.rejectShadowedRules === true,
    issues
  );

  const ok = !issues.some((issue) => issue.severity === "error");
  return {
    ok,
    issues
  };
}
