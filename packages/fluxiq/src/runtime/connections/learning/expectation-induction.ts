import {
  serializeCanonicalJson,
  type FactAtom,
  type FactTerm,
  type SymbolicObservation,
  type TransitionActionSpec,
  type TransitionExpectation
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits, isSecretAttributeName } from "../knowledge-base/index.ts";
import type { GeneralizedBindingVariable, ObservedTransitionSample } from "./types.ts";

export type LiteralPrimitive = string | number | boolean | null;

export const TARGET_VAR_TERM: FactTerm = Object.freeze({
  kind: "variable",
  name: "$target",
  valueType: "nodeId"
});

export function isJsonPrimitive(value: JsonValue | undefined): value is LiteralPrimitive {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

export function isExposedNonSecretAttribute(environment: Environment, attribute: string): boolean {
  if (isSecretAttributeName(attribute)) return false;
  const declaration = environment.attributes[attribute];
  if (declaration === undefined) return false;
  return isAttributeExposedToReasoner(declaration);
}

export function isSafeAtomForEnvironment(atom: FactAtom, environment: Environment): boolean {
  if (atom.predicate === "node_attr" || atom.predicate === "attr_changed") {
    const attrArg = atom.args[1];
    if (attrArg?.kind !== "literal" || typeof attrArg.value !== "string") return false;
    return isExposedNonSecretAttribute(environment, attrArg.value);
  }
  if (atom.predicate === "offers_action") {
    const actionArg = atom.args[1];
    if (actionArg?.kind !== "literal" || typeof actionArg.value !== "string") return false;
    return Object.hasOwn(environment.actions, actionArg.value);
  }
  return true;
}

export function extractGroundViewAtoms(
  observations: readonly SymbolicObservation[],
  facts: readonly FactAtom[] | undefined,
  environment: Environment
): Map<string, FactAtom> {
  const atoms = new Map<string, FactAtom>();

  for (const obs of observations) {
    if (obs.truth !== "true" || obs.nodeId !== undefined) continue;
    if (obs.args.some((arg) => arg.kind === "nodeId")) continue;
    const atom: FactAtom = { predicate: obs.predicate, args: [...obs.args] };
    if (!isSafeAtomForEnvironment(atom, environment)) continue;
    atoms.set(serializeCanonicalJson(atom), atom);
  }

  for (const fact of facts ?? []) {
    if (fact.args.some((arg) => arg.kind === "nodeId")) continue;
    if (!isSafeAtomForEnvironment(fact, environment)) continue;
    atoms.set(serializeCanonicalJson(fact), fact);
  }

  return atoms;
}

export function allEqualPrimitives(values: readonly LiteralPrimitive[]): boolean {
  if (values.length === 0) return false;
  const firstKey = serializeCanonicalJson(values[0]);
  for (let index = 1; index < values.length; index += 1) {
    if (serializeCanonicalJson(values[index]) !== firstKey) {
      return false;
    }
  }
  return true;
}

function inferPrimitiveValueType(values: readonly LiteralPrimitive[]): string | undefined {
  if (values.length === 0) return undefined;
  const firstType = typeof values[0];
  if (firstType !== "string" && firstType !== "number" && firstType !== "boolean") {
    return undefined;
  }
  for (const value of values) {
    if (typeof value !== firstType) return undefined;
  }
  return firstType;
}

function toVariableName(bindingKey: string): string {
  return bindingKey.startsWith("$") ? bindingKey : `$${bindingKey}`;
}

function findMatchingInputBindingKey(
  samples: readonly ObservedTransitionSample[],
  values: readonly LiteralPrimitive[]
): string | undefined {
  const firstBindings = samples[0]?.inputBindings;
  if (firstBindings === undefined) return undefined;

  const candidateKeys = Object.keys(firstBindings).sort(compareCodeUnits);
  for (const key of candidateKeys) {
    let matchesAll = true;
    for (let index = 0; index < samples.length; index += 1) {
      const sample = samples[index];
      const value = values[index];
      if (sample === undefined || value === undefined) {
        matchesAll = false;
        break;
      }
      const boundValue = sample.inputBindings?.[key];
      if (!isJsonPrimitive(boundValue) || boundValue !== value) {
        matchesAll = false;
        break;
      }
    }
    if (matchesAll) {
      return key;
    }
  }
  return undefined;
}

/** Anti-unifies a list of primitive values into either a constant literal or a typed `$var` binding. */
export function generalizeTermAcrossSamples(
  samples: readonly ObservedTransitionSample[],
  values: readonly LiteralPrimitive[],
  generalizedVarsByKey: Map<string, GeneralizedBindingVariable>
): FactTerm | undefined {
  if (values.length !== samples.length || values.length === 0) return undefined;
  const firstValue = values[0];
  if (firstValue === undefined) return undefined;

  if (allEqualPrimitives(values)) {
    return { kind: "literal", value: firstValue };
  }

  const bindingKey = findMatchingInputBindingKey(samples, values);
  if (bindingKey === undefined) return undefined;

  const variableName = toVariableName(bindingKey);
  const valueType = inferPrimitiveValueType(values);
  if (!generalizedVarsByKey.has(bindingKey)) {
    generalizedVarsByKey.set(bindingKey, {
      variableName,
      bindingKey,
      ...(valueType !== undefined ? { valueType } : {})
    });
  }

  return {
    kind: "variable",
    name: variableName,
    ...(valueType !== undefined ? { valueType } : {})
  };
}

/** Derives a generalized `TransitionActionSpec` from positive execution samples. */
export function deriveActionSpec(
  action: string,
  positiveSamples: readonly ObservedTransitionSample[],
  hasTargetNode: boolean,
  generalizedVarsByKey: Map<string, GeneralizedBindingVariable>
): TransitionActionSpec {
  const firstParams = positiveSamples[0]?.params;
  const derivedParams: Record<string, FactTerm> = {};

  if (firstParams !== undefined) {
    const commonKeys = Object.keys(firstParams)
      .filter((key) => {
        if (hasTargetNode && key === "target") return false;
        return positiveSamples.every(
          (sample) => sample.params !== undefined && Object.hasOwn(sample.params, key)
        );
      })
      .sort(compareCodeUnits);

    for (const key of commonKeys) {
      if (
        hasTargetNode &&
        positiveSamples.every(
          (sample) => sample.targetNodeId !== undefined && sample.params?.[key] === sample.targetNodeId
        )
      ) {
        derivedParams[key] = TARGET_VAR_TERM;
        continue;
      }

      const values: LiteralPrimitive[] = [];
      let allPrimitive = true;
      for (const sample of positiveSamples) {
        const raw = sample.params?.[key];
        if (!isJsonPrimitive(raw)) {
          allPrimitive = false;
          break;
        }
        values.push(raw);
      }
      if (!allPrimitive) continue;

      const generalized = generalizeTermAcrossSamples(
        positiveSamples,
        values,
        generalizedVarsByKey
      );
      if (generalized !== undefined) {
        derivedParams[key] = generalized;
      }
    }
  }

  return {
    action,
    ...(hasTargetNode ? { target: TARGET_VAR_TERM } : {}),
    ...(Object.keys(derivedParams).length > 0 ? { params: derivedParams } : {})
  };
}

function deriveCommonAddedNodePattern(
  positiveSamples: readonly ObservedTransitionSample[],
  environment: Environment
): FactAtom | undefined {
  const addedRoleSets = positiveSamples.map((sample) => {
    const addedSet = new Set(sample.stateDiff.nodesAdded);
    const roles = new Set<string>();
    for (const obs of sample.afterObservations) {
      if (obs.truth !== "true" || obs.predicate !== "node_attr") continue;
      const nodeArg = obs.args[0];
      const attrArg = obs.args[1];
      const valArg = obs.args[2];
      if (
        nodeArg?.kind === "nodeId" &&
        addedSet.has(nodeArg.nodeId) &&
        attrArg?.kind === "literal" &&
        attrArg.value === "role" &&
        valArg?.kind === "literal" &&
        typeof valArg.value === "string" &&
        isExposedNonSecretAttribute(environment, "role")
      ) {
        roles.add(valArg.value);
      }
    }
    return roles;
  });

  const firstRoles = addedRoleSets[0];
  if (firstRoles === undefined || firstRoles.size === 0) return undefined;
  for (const role of [...firstRoles].sort(compareCodeUnits)) {
    if (addedRoleSets.every((set) => set.has(role))) {
      return {
        predicate: "node_attr",
        args: [
          { kind: "variable", name: "$added", valueType: "nodeId" },
          { kind: "literal", value: "role" },
          { kind: "literal", value: role }
        ]
      };
    }
  }
  return undefined;
}

/** Derives common expected `TransitionExpectation[]` across positive samples' `stateDiff`s and post-observations. */
export function deriveCommonExpectations(
  positiveSamples: readonly ObservedTransitionSample[],
  environment: Environment,
  hasTargetNode: boolean,
  generalizedVarsByKey: Map<string, GeneralizedBindingVariable>
): TransitionExpectation[] {
  const expectations: TransitionExpectation[] = [];
  const firstSample = positiveSamples[0];
  if (firstSample === undefined) return expectations;

  const firstContextFields = new Set(
    firstSample.stateDiff.contextChanged.map((change) => change.field)
  );
  const commonContextFields = [...firstContextFields]
    .filter((field) =>
      positiveSamples.every((sample) =>
        sample.stateDiff.contextChanged.some((change) => change.field === field)
      )
    )
    .sort(compareCodeUnits);

  for (const field of commonContextFields) {
    const nextValues: LiteralPrimitive[] = [];
    let allPrimitive = true;
    for (const sample of positiveSamples) {
      const change = sample.stateDiff.contextChanged.find((entry) => entry.field === field);
      if (change === undefined || !isJsonPrimitive(change.nextValue)) {
        allPrimitive = false;
        break;
      }
      nextValues.push(change.nextValue);
    }

    const generalizedExpected = allPrimitive
      ? generalizeTermAcrossSamples(positiveSamples, nextValues, generalizedVarsByKey)
      : undefined;

    expectations.push({
      kind: "context_changed",
      field,
      ...(generalizedExpected !== undefined ? { expectedValue: generalizedExpected } : {})
    });
  }

  if (hasTargetNode) {
    const firstTargetAttrs = new Set(
      firstSample.stateDiff.attrsChanged
        .filter(
          (change) =>
            change.nodeId === firstSample.targetNodeId &&
            isExposedNonSecretAttribute(environment, change.attribute)
        )
        .map((change) => change.attribute)
    );

    const commonTargetAttrs = [...firstTargetAttrs]
      .filter((attribute) =>
        positiveSamples.every((sample) =>
          sample.stateDiff.attrsChanged.some(
            (change) => change.nodeId === sample.targetNodeId && change.attribute === attribute
          )
        )
      )
      .sort(compareCodeUnits);

    for (const attribute of commonTargetAttrs) {
      const nextValues: LiteralPrimitive[] = [];
      let allPrimitive = true;
      for (const sample of positiveSamples) {
        const change = sample.stateDiff.attrsChanged.find(
          (entry) => entry.nodeId === sample.targetNodeId && entry.attribute === attribute
        );
        if (change === undefined || !isJsonPrimitive(change.nextValue)) {
          allPrimitive = false;
          break;
        }
        nextValues.push(change.nextValue);
      }

      const generalizedExpected = allPrimitive
        ? generalizeTermAcrossSamples(positiveSamples, nextValues, generalizedVarsByKey)
        : undefined;

      expectations.push({
        kind: "attr_changed",
        target: TARGET_VAR_TERM,
        attribute,
        ...(generalizedExpected !== undefined ? { expectedValue: generalizedExpected } : {})
      });
    }

    if (
      positiveSamples.every(
        (sample) =>
          sample.targetNodeId !== undefined &&
          sample.stateDiff.nodesRemoved.includes(sample.targetNodeId)
      )
    ) {
      expectations.push({ kind: "node_removed", target: TARGET_VAR_TERM });
    }
  }

  if (positiveSamples.every((sample) => sample.stateDiff.nodesAdded.length > 0)) {
    const addedPattern = deriveCommonAddedNodePattern(positiveSamples, environment);
    expectations.push({
      kind: "node_added",
      nodeVar: "$added",
      ...(addedPattern !== undefined ? { nodePattern: addedPattern } : {})
    });
  }

  if (positiveSamples.every((sample) => sample.stateDiff.dataReturned !== undefined)) {
    expectations.push({ kind: "data_returned", valueVar: "$data" });
  }

  const newViewAtomsPerSample = positiveSamples.map((sample) => {
    const beforeSet = extractGroundViewAtoms(sample.beforeObservations, sample.beforeFacts, environment);
    const afterMap = extractGroundViewAtoms(sample.afterObservations, undefined, environment);
    const novel = new Map<string, FactAtom>();
    for (const [key, atom] of afterMap.entries()) {
      if (!beforeSet.has(key) && atom.predicate !== "view_context") {
        novel.set(key, atom);
      }
    }
    return novel;
  });

  const firstNovel = newViewAtomsPerSample[0];
  if (firstNovel !== undefined) {
    for (const key of [...firstNovel.keys()].sort(compareCodeUnits)) {
      if (newViewAtomsPerSample.every((map) => map.has(key))) {
        const atom = firstNovel.get(key);
        if (atom !== undefined) {
          expectations.push({ kind: "fact", atom, truth: "true" });
        }
      }
    }
  }

  return expectations;
}
