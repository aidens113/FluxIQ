import type {
  ConditionClause,
  ConnectionRule,
  ContrastiveProofTree,
  FactAtom,
  FactTerm,
  GoalSpec,
  TransitionActionSpec,
  TruthValue,
  WinningDecision
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { buildAtomKey, factTermsEqual, serializeFactTerm } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { ChunkCompilationInput, ChunkParameterBinding } from "./types.ts";

export type PrimitiveInputEntry = {
  readonly key: string;
  readonly value: string | number | boolean | null;
  readonly valueType?: string;
};

export type WinningStepRecord = {
  readonly tree: ContrastiveProofTree;
  readonly winner: WinningDecision;
  readonly action: TransitionActionSpec;
  readonly targetVarName?: string;
};

export function variableTerm(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

export function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

export function makeConditionClause(
  atom: FactAtom,
  expectedTruth?: TruthValue
): ConditionClause {
  return expectedTruth !== undefined ? { atom, expectedTruth } : { atom };
}

function inferPrimitiveValueType(value: string | number | boolean | null): string | undefined {
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return undefined;
}

function collectGoalInputBindings(goal: GoalSpec, out: Record<string, JsonValue>): void {
  if (goal.inputBindings !== undefined) {
    for (const key of Object.keys(goal.inputBindings).sort(compareCodeUnits)) {
      const val = goal.inputBindings[key];
      if (val !== undefined && !Object.hasOwn(out, key)) {
        out[key] = val;
      }
    }
  }
  if (goal.kind === "sequence") {
    for (const step of goal.steps) {
      collectGoalInputBindings(step, out);
    }
  } else if (goal.kind === "for_each") {
    collectGoalInputBindings(goal.source, out);
    collectGoalInputBindings(goal.itemGoal, out);
  } else if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) {
      collectGoalInputBindings(alt, out);
    }
  }
}

/** Collects sorted primitive `goal.inputBindings` entries for deterministic `$var` parameterization. */
export function buildPrimitiveInputEntries(goal: GoalSpec): readonly PrimitiveInputEntry[] {
  const merged: Record<string, JsonValue> = {};
  collectGoalInputBindings(goal, merged);

  const entries: PrimitiveInputEntry[] = [];
  for (const key of Object.keys(merged).sort(compareCodeUnits)) {
    const raw = merged[key];
    if (
      typeof raw === "string" ||
      typeof raw === "number" ||
      typeof raw === "boolean" ||
      raw === null
    ) {
      const valueType = inferPrimitiveValueType(raw);
      entries.push({
        key,
        value: raw,
        ...(valueType !== undefined ? { valueType } : {})
      });
    }
  }
  return entries;
}

/** Resolves a stable target variable name for one winning action step. */
export function resolveTargetVariableName(
  winner: WinningDecision,
  action: TransitionActionSpec,
  preferredVarName: string | undefined,
  stepOrder: number
): string | undefined {
  if (action.target === undefined) return undefined;
  if (action.target.kind === "variable") return action.target.name;

  if (preferredVarName !== undefined) {
    const preferredTerm = winner.bindings[preferredVarName];
    if (preferredTerm !== undefined && factTermsEqual(preferredTerm, action.target)) {
      return preferredVarName;
    }
  }

  for (const key of Object.keys(winner.bindings).sort(compareCodeUnits)) {
    const bound = winner.bindings[key];
    if (bound !== undefined && factTermsEqual(bound, action.target)) {
      return key;
    }
  }

  return stepOrder === 0 ? "target" : `target_${String(stepOrder)}`;
}

function findBoundVariableForNode(
  nodeId: string,
  bindings: Readonly<Record<string, FactTerm>>,
  preferredTargetNodeId?: string,
  preferredTargetVar?: string
): string {
  if (
    preferredTargetNodeId !== undefined &&
    preferredTargetVar !== undefined &&
    nodeId === preferredTargetNodeId
  ) {
    return preferredTargetVar;
  }
  for (const key of Object.keys(bindings).sort(compareCodeUnits)) {
    const term = bindings[key];
    if (term?.kind === "nodeId" && term.nodeId === nodeId) {
      return key;
    }
  }
  return "node";
}

/** Generalizes ephemeral `nodeId` terms and literals matching `goal.inputBindings` into typed variables. */
export function generalizeValueTerm(
  term: FactTerm,
  inputEntries: readonly PrimitiveInputEntry[],
  recordedParams: Map<string, ChunkParameterBinding>,
  bindings: Readonly<Record<string, FactTerm>>,
  preferredTargetNodeId?: string,
  preferredTargetVar?: string
): { readonly term: FactTerm; readonly matchedInputKey?: string } {
  if (term.kind === "nodeId") {
    const varName = findBoundVariableForNode(
      term.nodeId,
      bindings,
      preferredTargetNodeId,
      preferredTargetVar
    );
    return { term: variableTerm(varName, "nodeId") };
  }

  if (term.kind === "literal") {
    for (const entry of inputEntries) {
      if (entry.value === term.value) {
        const variableName = `$${entry.key}`;
        if (!recordedParams.has(entry.key)) {
          recordedParams.set(entry.key, {
            inputKey: entry.key,
            variableName,
            ...(entry.valueType !== undefined ? { valueType: entry.valueType } : {}),
            sampleValue: entry.value
          });
        }
        return {
          term: variableTerm(variableName, entry.valueType),
          matchedInputKey: entry.key
        };
      }
    }
  }

  return { term };
}

function isStructuralMetadataArg(predicate: string, argIndex: number): boolean {
  if (predicate === "node_attr" || predicate === "attr_changed") return argIndex === 1;
  if (predicate === "offers_action") return argIndex === 1;
  if (predicate === "phrase_concept") return argIndex === 1 || argIndex === 2;
  if (predicate === "active_goal_kind") return argIndex === 0;
  if (predicate === "input_binding") return argIndex === 0;
  if (predicate === "matches_query") return argIndex === 1;
  return false;
}

/** Generalizes value arguments in a FactAtom while preserving structural predicate metadata arguments. */
export function generalizeAtom(
  atom: FactAtom,
  inputEntries: readonly PrimitiveInputEntry[],
  recordedParams: Map<string, ChunkParameterBinding>,
  bindings: Readonly<Record<string, FactTerm>>,
  preferredTargetNodeId?: string,
  preferredTargetVar?: string
): FactAtom {
  const args = atom.args.map((arg, index) => {
    if (isStructuralMetadataArg(atom.predicate, index)) {
      if (arg.kind === "nodeId") {
        const varName = findBoundVariableForNode(
          arg.nodeId,
          bindings,
          preferredTargetNodeId,
          preferredTargetVar
        );
        return variableTerm(varName, "nodeId");
      }
      return arg;
    }
    return generalizeValueTerm(
      arg,
      inputEntries,
      recordedParams,
      bindings,
      preferredTargetNodeId,
      preferredTargetVar
    ).term;
  });
  return { predicate: atom.predicate, args };
}

function buildPortableClauseKey(clause: ConditionClause): string {
  const truth = clause.expectedTruth ?? "true";
  const { predicate, args } = clause.atom;

  if (predicate === "offers_action") return `offers_action:${truth}`;
  if (predicate === "control_unavailable") return `control_unavailable:${truth}`;
  if (predicate === "view_blocked") return `view_blocked:${truth}`;

  const normalizedArgs = args.map((arg, index) =>
    arg.kind === "nodeId" || arg.kind === "variable"
      ? `_${String(index)}`
      : serializeFactTerm(arg)
  );
  return `${predicate}(${normalizedArgs.join(",")}):${truth}`;
}

function normalizeEntryClause(
  clause: ConditionClause,
  entryAction: TransitionActionSpec,
  entryTargetVar: string | undefined,
  entryTargetNodeId: string | undefined,
  entryBindings: Readonly<Record<string, FactTerm>>,
  inputEntries: readonly PrimitiveInputEntry[],
  recordedParams: Map<string, ChunkParameterBinding>
): ConditionClause {
  const { predicate } = clause.atom;
  if (predicate === "offers_action" && entryTargetVar !== undefined) {
    return makeConditionClause(
      {
        predicate: "offers_action",
        args: [variableTerm(entryTargetVar, "nodeId"), literalTerm(entryAction.action)]
      },
      clause.expectedTruth
    );
  }
  if (predicate === "control_unavailable" && entryTargetVar !== undefined) {
    return makeConditionClause(
      { predicate: "control_unavailable", args: [variableTerm(entryTargetVar, "nodeId")] },
      clause.expectedTruth ?? "unknown"
    );
  }
  if (predicate === "view_blocked") {
    return makeConditionClause(
      { predicate: "view_blocked", args: [variableTerm("reason", "string")] },
      clause.expectedTruth ?? "unknown"
    );
  }
  return makeConditionClause(
    generalizeAtom(
      clause.atom,
      inputEntries,
      recordedParams,
      entryBindings,
      entryTargetNodeId,
      entryTargetVar
    ),
    clause.expectedTruth
  );
}

function extractDerivationSupportingClauses(tree: ContrastiveProofTree): ConditionClause[] {
  const root = tree.derivation[0];
  if (root === undefined || root.children === undefined) return [];
  return root.children.map((child) =>
    makeConditionClause(child.atom, child.truth === "true" ? undefined : child.truth)
  );
}

function isBlockedViewStatePresent(workingMemory: WorkingMemoryState | undefined): boolean {
  if (workingMemory === undefined) return false;
  const phrases = workingMemory.observationsByPredicate.get("phrase_concept") ?? [];
  return phrases.some(
    (obs) =>
      obs.args[1]?.kind === "literal" &&
      (obs.args[1].value === "auth_gate" || obs.args[1].value === "validation_error")
  );
}

function deduplicateClauses(clauses: readonly ConditionClause[]): ConditionClause[] {
  const seen = new Set<string>();
  const unique: ConditionClause[] = [];
  for (const clause of clauses) {
    const key = buildAtomKey(clause.atom, clause.expectedTruth ?? "true");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clause);
  }
  return unique;
}

/** Extracts portable entry-state guard preconditions (`when`) shared across the verified trace. */
export function extractInitialGuardClauses(params: {
  readonly winningSteps: readonly WinningStepRecord[];
  readonly kb: ChunkCompilationInput["kb"];
  readonly entryWorkingMemory: WorkingMemoryState | undefined;
  readonly entryInputKeys: readonly string[];
  readonly inputEntries: readonly PrimitiveInputEntry[];
  readonly recordedParams: Map<string, ChunkParameterBinding>;
}): ConditionClause[] {
  const {
    winningSteps,
    kb,
    entryWorkingMemory,
    entryInputKeys,
    inputEntries,
    recordedParams
  } = params;

  const entry = winningSteps[0]!;
  const entryTargetNodeId =
    entry.action.target?.kind === "nodeId" ? entry.action.target.nodeId : undefined;
  const clauses: ConditionClause[] = [];

  const resolvedRules: (ConnectionRule | undefined)[] = winningSteps.map((step) =>
    kb?.rulesById.get(step.winner.ruleId)
  );
  const allRulesResolved = kb !== undefined && resolvedRules.every((rule) => rule !== undefined);

  const stepClauseLists: readonly (readonly ConditionClause[])[] = allRulesResolved
    ? resolvedRules.map((rule) => rule!.when)
    : winningSteps.map((step) => extractDerivationSupportingClauses(step.tree));
  const entryClauses = stepClauseLists[0] ?? [];

  if (winningSteps.length === 1) {
    for (const clause of entryClauses) {
      if (clause.atom.predicate === "node_attr") continue;
      clauses.push(
        normalizeEntryClause(
          clause,
          entry.action,
          entry.targetVarName,
          entryTargetNodeId,
          entry.winner.bindings,
          inputEntries,
          recordedParams
        )
      );
    }
  } else {
    const keySets = stepClauseLists.map(
      (list) => new Set(list.map((clause) => buildPortableClauseKey(clause)))
    );
    for (const clause of entryClauses) {
      const portableKey = buildPortableClauseKey(clause);
      if (keySets.every((set) => set.has(portableKey))) {
        clauses.push(
          normalizeEntryClause(
            clause,
            entry.action,
            entry.targetVarName,
            entryTargetNodeId,
            entry.winner.bindings,
            inputEntries,
            recordedParams
          )
        );
      }
    }
  }

  if (!allRulesResolved) {
    if (entry.targetVarName !== undefined) {
      clauses.push(
        makeConditionClause(
          { predicate: "control_unavailable", args: [variableTerm(entry.targetVarName, "nodeId")] },
          "unknown"
        )
      );
    }
    if (!isBlockedViewStatePresent(entryWorkingMemory)) {
      clauses.push(
        makeConditionClause(
          { predicate: "view_blocked", args: [variableTerm("reason", "string")] },
          "unknown"
        )
      );
    }
  }

  if (entry.targetVarName !== undefined) {
    clauses.push(
      makeConditionClause({
        predicate: "offers_action",
        args: [variableTerm(entry.targetVarName, "nodeId"), literalTerm(entry.action.action)]
      })
    );
  }

  for (const inputKey of entryInputKeys) {
    const binding = recordedParams.get(inputKey);
    if (binding === undefined) continue;
    clauses.push(
      makeConditionClause({
        predicate: "input_binding",
        args: [literalTerm(binding.inputKey), variableTerm(binding.variableName, binding.valueType)]
      })
    );
  }

  return deduplicateClauses(clauses);
}

/** Extracts the chunk's goal head atom and `verify` postconditions from a `GoalSpec`. */
export function extractGoalAtomAndVerify(
  goal: GoalSpec,
  inputEntries: readonly PrimitiveInputEntry[],
  recordedParams: Map<string, ChunkParameterBinding>
): { readonly goalAtom: FactAtom; readonly verify: ConditionClause[] } {
  const emptyBindings: Readonly<Record<string, FactTerm>> = {};

  if (goal.kind === "achieve_facts") {
    const primaryClause = goal.facts[0]!;
    const goalAtom = generalizeAtom(primaryClause.atom, inputEntries, recordedParams, emptyBindings);
    const verifySource =
      goal.verify !== undefined && goal.verify.length > 0 ? goal.verify : goal.facts;
    const verify = verifySource.map((clause) =>
      makeConditionClause(
        generalizeAtom(clause.atom, inputEntries, recordedParams, emptyBindings),
        clause.expectedTruth
      )
    );
    return { goalAtom, verify };
  }

  if (goal.kind === "sequence") {
    const finalSubgoal = goal.steps[goal.steps.length - 1]!;
    const inner = extractGoalAtomAndVerify(finalSubgoal, inputEntries, recordedParams);
    const verify =
      goal.verify !== undefined && goal.verify.length > 0
        ? goal.verify.map((clause) =>
            makeConditionClause(
              generalizeAtom(clause.atom, inputEntries, recordedParams, emptyBindings),
              clause.expectedTruth
            )
          )
        : inner.verify;
    return { goalAtom: inner.goalAtom, verify };
  }

  if (goal.kind === "any_of") {
    return extractGoalAtomAndVerify(goal.alternatives[0]!, inputEntries, recordedParams);
  }

  if (goal.kind === "for_each") {
    extractGoalAtomAndVerify(goal.source, inputEntries, recordedParams);
    const inner = extractGoalAtomAndVerify(goal.itemGoal, inputEntries, recordedParams);
    const verify =
      goal.verify !== undefined && goal.verify.length > 0
        ? goal.verify.map((clause) =>
            makeConditionClause(
              generalizeAtom(clause.atom, inputEntries, recordedParams, emptyBindings),
              clause.expectedTruth
            )
          )
        : inner.verify;
    return { goalAtom: inner.goalAtom, verify };
  }

  const goalAtom: FactAtom =
    goal.fromPattern !== undefined
      ? generalizeAtom(goal.fromPattern, inputEntries, recordedParams, emptyBindings)
      : { predicate: "extract_data", args: [literalTerm(goal.fields.join(","))] };
  const verify = (goal.verify ?? []).map((clause) =>
    makeConditionClause(
      generalizeAtom(clause.atom, inputEntries, recordedParams, emptyBindings),
      clause.expectedTruth
    )
  );
  return { goalAtom, verify };
}
