import {
  serializeCanonicalJson,
  type FactAtom,
  type FactTerm,
  type SymbolicObservation,
  type TransitionExpectation,
  type TransitionRule
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { groundAttributeText } from "../grounding/index.ts";
import {
  factTermsEqual,
  substituteAtom,
  substituteTerm,
  type Bindings
} from "../inference/index.ts";
import {
  compareCodeUnits,
  isSecretAttributeName,
  type CompiledKnowledgeBase
} from "../knowledge-base/index.ts";
import {
  ingestEnvironmentView,
  type WorkingMemoryNodeSnapshot,
  type WorkingMemoryState
} from "../working-memory/index.ts";
import type { ObservedTransitionSample, VerificationRecording } from "./types.ts";

export type PreparedTransitionCheck = {
  readonly recordingId: string;
  readonly sample: ObservedTransitionSample;
  readonly workingMemory: WorkingMemoryState;
};

function buildWorkingMemoryFromSample(
  sample: ObservedTransitionSample,
  environment: Environment
): WorkingMemoryState {
  const observations: SymbolicObservation[] = [...sample.beforeObservations];
  const nodeAttrsById = new Map<string, Record<string, JsonValue>>();
  const nodeActionsById = new Map<string, Set<string>>();
  const parentById = new Map<string, string>();
  const childrenById = new Map<string, Set<string>>();
  const allNodeIds = new Set<string>();
  const context: Record<string, string> = {};

  function ensureNode(nodeId: string): void {
    allNodeIds.add(nodeId);
    if (!nodeAttrsById.has(nodeId)) nodeAttrsById.set(nodeId, {});
    if (!nodeActionsById.has(nodeId)) nodeActionsById.set(nodeId, new Set<string>());
    if (!childrenById.has(nodeId)) childrenById.set(nodeId, new Set<string>());
  }

  for (const obs of observations) {
    if (obs.nodeId !== undefined) ensureNode(obs.nodeId);
    if (obs.truth !== "true") continue;

    if (obs.predicate === "node_attr") {
      const nodeArg = obs.args[0];
      const attrArg = obs.args[1];
      const valArg = obs.args[2];
      if (
        nodeArg?.kind === "nodeId" &&
        attrArg?.kind === "literal" &&
        typeof attrArg.value === "string" &&
        valArg !== undefined
      ) {
        ensureNode(nodeArg.nodeId);
        const attrs = nodeAttrsById.get(nodeArg.nodeId);
        if (attrs !== undefined) {
          attrs[attrArg.value] =
            valArg.kind === "literal"
              ? valArg.value
              : valArg.kind === "nodeId"
                ? valArg.nodeId
                : valArg.name;
        }
      }
    } else if (obs.predicate === "offers_action") {
      const nodeArg = obs.args[0];
      const actionArg = obs.args[1];
      if (
        nodeArg?.kind === "nodeId" &&
        actionArg?.kind === "literal" &&
        typeof actionArg.value === "string"
      ) {
        ensureNode(nodeArg.nodeId);
        nodeActionsById.get(nodeArg.nodeId)?.add(actionArg.value);
      }
    } else if (obs.predicate === "child_of") {
      const childArg = obs.args[0];
      const parentArg = obs.args[1];
      if (childArg?.kind === "nodeId" && parentArg?.kind === "nodeId") {
        ensureNode(childArg.nodeId);
        ensureNode(parentArg.nodeId);
        parentById.set(childArg.nodeId, parentArg.nodeId);
        childrenById.get(parentArg.nodeId)?.add(childArg.nodeId);
      }
    } else if (obs.predicate === "view_context") {
      const keyArg = obs.args[0];
      const valArg = obs.args[1];
      if (
        keyArg?.kind === "literal" &&
        typeof keyArg.value === "string" &&
        valArg?.kind === "literal" &&
        typeof valArg.value === "string"
      ) {
        context[keyArg.value] = valArg.value;
      }
    }
  }

  if (sample.targetNodeId !== undefined) {
    ensureNode(sample.targetNodeId);
    const existingAttrs = nodeAttrsById.get(sample.targetNodeId) ?? {};
    const existingActions = nodeActionsById.get(sample.targetNodeId) ?? new Set<string>();

    if (!existingActions.has(sample.action)) {
      existingActions.add(sample.action);
      observations.push({
        id: `synth:offers:${sample.sampleId}`,
        predicate: "offers_action",
        args: [
          { kind: "nodeId", nodeId: sample.targetNodeId },
          { kind: "literal", value: sample.action }
        ],
        truth: "true",
        stepIndex: 0,
        observedAtMs: sample.observedAtMs ?? 0,
        nodeId: sample.targetNodeId,
        evidenceGrade: "observed_fact",
        source: "learning.promote.synth"
      });
    }

    if (sample.targetAttributes !== undefined) {
      for (const attrName of Object.keys(sample.targetAttributes).sort(compareCodeUnits)) {
        if (Object.hasOwn(existingAttrs, attrName)) continue;
        if (isSecretAttributeName(attrName)) continue;
        const decl = environment.attributes[attrName];
        if (decl === undefined || !isAttributeExposedToReasoner(decl)) continue;
        const rawVal = sample.targetAttributes[attrName];
        if (
          rawVal === null ||
          typeof rawVal === "string" ||
          typeof rawVal === "number" ||
          typeof rawVal === "boolean"
        ) {
          existingAttrs[attrName] = rawVal;
          observations.push({
            id: `synth:attr:${sample.sampleId}:${attrName}`,
            predicate: "node_attr",
            args: [
              { kind: "nodeId", nodeId: sample.targetNodeId },
              { kind: "literal", value: attrName },
              { kind: "literal", value: rawVal }
            ],
            truth: "true",
            stepIndex: 0,
            observedAtMs: sample.observedAtMs ?? 0,
            nodeId: sample.targetNodeId,
            evidenceGrade: "observed_fact",
            source: "learning.promote.synth"
          });
        }
      }
    }
  }

  const nodes = new Map<string, WorkingMemoryNodeSnapshot>();
  const rootNodeIds: string[] = [];
  for (const nodeId of [...allNodeIds].sort(compareCodeUnits)) {
    const parentId = parentById.get(nodeId);
    if (parentId === undefined) rootNodeIds.push(nodeId);
    nodes.set(nodeId, {
      nodeId,
      ...(parentId !== undefined ? { parentId } : {}),
      childIds: [...(childrenById.get(nodeId) ?? [])].sort(compareCodeUnits),
      attributes: Object.freeze(nodeAttrsById.get(nodeId) ?? {}),
      actions: [...(nodeActionsById.get(nodeId) ?? [])].sort(compareCodeUnits),
      secretAttributeNames: []
    });
  }

  const observationsByPredicate = new Map<string, SymbolicObservation[]>();
  const observationsByNodeId = new Map<string, SymbolicObservation[]>();
  for (const obs of observations) {
    const byPred = observationsByPredicate.get(obs.predicate);
    if (byPred !== undefined) byPred.push(obs);
    else observationsByPredicate.set(obs.predicate, [obs]);
    if (obs.nodeId !== undefined) {
      const byNode = observationsByNodeId.get(obs.nodeId);
      if (byNode !== undefined) byNode.push(obs);
      else observationsByNodeId.set(obs.nodeId, [obs]);
    }
  }

  return {
    snapshotId: `sample:${sample.sampleId}`,
    environmentId: environment.id,
    stepIndex: 0,
    observedAtMs: sample.observedAtMs ?? 0,
    settled: true,
    context: Object.freeze(context),
    nodes,
    rootNodeIds: Object.freeze(rootNodeIds),
    observations: Object.freeze(observations),
    observationsByPredicate,
    observationsByNodeId,
    stateSignature: `sig:${sample.sampleId}`,
    resolveRef: () => undefined
  };
}

/** Normalizes both sample-based and EnvironmentView-based held-out recordings into runnable checks. */
export function prepareVerificationChecks(
  recordings: readonly VerificationRecording[],
  kb: CompiledKnowledgeBase,
  environment: Environment
): PreparedTransitionCheck[] {
  const prepared: PreparedTransitionCheck[] = [];

  for (const recording of recordings) {
    if ("samples" in recording) {
      for (const sample of recording.samples) {
        prepared.push({
          recordingId: recording.recordingId,
          sample,
          workingMemory: buildWorkingMemoryFromSample(sample, environment)
        });
      }
      continue;
    }

    const beforeWm = ingestEnvironmentView({
      environment,
      view: recording.beforeView,
      lexicon: kb.lexicon,
      groundText: (groundInput) =>
        groundAttributeText({
          nodeId: groundInput.nodeId,
          attribute: groundInput.attribute,
          text: groundInput.text,
          lexicon: groundInput.lexicon ?? kb.lexicon,
          stepIndex: groundInput.stepIndex,
          observedAtMs: groundInput.observedAtMs
        }),
      viewSequence: 0,
      observedAtMs: recording.observedAtMs ?? 0
    });

    const afterWm = ingestEnvironmentView({
      environment,
      view: recording.afterView,
      previous: beforeWm,
      lexicon: kb.lexicon,
      groundText: (groundInput) =>
        groundAttributeText({
          nodeId: groundInput.nodeId,
          attribute: groundInput.attribute,
          text: groundInput.text,
          lexicon: groundInput.lexicon ?? kb.lexicon,
          stepIndex: groundInput.stepIndex,
          observedAtMs: groundInput.observedAtMs
        }),
      viewSequence: 1,
      observedAtMs: recording.observedAtMs ?? 1,
      ...(recording.dataReturned !== undefined ? { dataReturned: recording.dataReturned } : {})
    });

    let resolvedTargetNodeId = recording.targetNodeId;
    if (resolvedTargetNodeId === undefined && recording.targetRef !== undefined) {
      for (const nodeId of beforeWm.nodes.keys()) {
        if (beforeWm.resolveRef(nodeId) === recording.targetRef) {
          resolvedTargetNodeId = nodeId;
          break;
        }
      }
    }

    const contextKey =
      recording.contextKey ??
      beforeWm.context.screen ??
      `${environment.id}:${recording.recordingId}`;

    const sample: ObservedTransitionSample = {
      sampleId: `${recording.recordingId}:0`,
      contextKey,
      beforeObservations: beforeWm.observations,
      action: recording.action,
      ...(resolvedTargetNodeId !== undefined ? { targetNodeId: resolvedTargetNodeId } : {}),
      ...(recording.params !== undefined ? { params: recording.params } : {}),
      afterObservations: afterWm.observations,
      stateDiff: afterWm.diffFromPrevious ?? {
        nodesAdded: [],
        nodesRemoved: [],
        attrsChanged: [],
        contextChanged: []
      },
      outcome: recording.outcome ?? "matched",
      ...(recording.errorKind !== undefined ? { errorKind: recording.errorKind } : {}),
      ...(recording.inputBindings !== undefined ? { inputBindings: recording.inputBindings } : {}),
      ...(recording.observedAtMs !== undefined ? { observedAtMs: recording.observedAtMs } : {})
    };

    prepared.push({ recordingId: recording.recordingId, sample, workingMemory: beforeWm });
  }

  return prepared;
}

function resolveExpectedTermValue(
  term: FactTerm,
  bindings: Bindings,
  inputBindings: Readonly<Record<string, JsonValue>> | undefined
): JsonValue | undefined {
  const substituted = substituteTerm(term, bindings);
  if (substituted.kind === "literal") return substituted.value;
  if (substituted.kind === "nodeId") return substituted.nodeId;
  if (inputBindings !== undefined) {
    if (Object.hasOwn(inputBindings, substituted.name)) return inputBindings[substituted.name];
    const stripped = substituted.name.startsWith("$")
      ? substituted.name.slice(1)
      : substituted.name;
    if (Object.hasOwn(inputBindings, stripped)) return inputBindings[stripped];
  }
  return undefined;
}

/** Checks whether a rule binding corresponds to the concrete action target and params in a recorded sample. */
export function doesBindingMatchRecordedInvocation(
  candidate: TransitionRule,
  sample: ObservedTransitionSample,
  bindings: Bindings
): boolean {
  if (candidate.do.target !== undefined && sample.targetNodeId !== undefined) {
    const resolvedTarget = substituteTerm(candidate.do.target, bindings);
    if (resolvedTarget.kind !== "nodeId" || resolvedTarget.nodeId !== sample.targetNodeId) {
      return false;
    }
  }

  if (candidate.do.params !== undefined && sample.params !== undefined) {
    for (const [key, term] of Object.entries(candidate.do.params)) {
      if (!Object.hasOwn(sample.params, key)) continue;
      const expectedValue = resolveExpectedTermValue(term, bindings, sample.inputBindings);
      if (expectedValue === undefined) continue;
      if (serializeCanonicalJson(expectedValue) !== serializeCanonicalJson(sample.params[key])) {
        return false;
      }
    }
  }

  return true;
}

/** Verifies one `TransitionExpectation` against a recorded sample's post-state diff and observations. */
export function checkSingleExpectation(
  expectation: TransitionExpectation,
  sample: ObservedTransitionSample,
  bindings: Bindings
): { readonly ok: boolean; readonly expected: string; readonly observed: string } {
  switch (expectation.kind) {
    case "context_changed": {
      const change = sample.stateDiff.contextChanged.find(
        (entry) => entry.field === expectation.field
      );
      const expectedValue =
        expectation.expectedValue !== undefined
          ? resolveExpectedTermValue(expectation.expectedValue, bindings, sample.inputBindings)
          : undefined;
      const expected =
        expectedValue !== undefined
          ? `context_changed(${expectation.field}=${serializeCanonicalJson(expectedValue)})`
          : `context_changed(${expectation.field})`;

      if (change === undefined) {
        return {
          ok: false,
          expected,
          observed: `contextChanged=${serializeCanonicalJson(sample.stateDiff.contextChanged)}`
        };
      }
      if (
        expectedValue !== undefined &&
        serializeCanonicalJson(change.nextValue) !== serializeCanonicalJson(expectedValue)
      ) {
        return {
          ok: false,
          expected,
          observed: `context_changed(${expectation.field}=${serializeCanonicalJson(change.nextValue ?? null)})`
        };
      }
      return {
        ok: true,
        expected,
        observed: `context_changed(${expectation.field}=${serializeCanonicalJson(change.nextValue ?? null)})`
      };
    }

    case "attr_changed": {
      const resolvedTarget = substituteTerm(expectation.target, bindings);
      const targetId = resolvedTarget.kind === "nodeId" ? resolvedTarget.nodeId : sample.targetNodeId;
      const change = sample.stateDiff.attrsChanged.find(
        (entry) =>
          entry.attribute === expectation.attribute &&
          (targetId === undefined || entry.nodeId === targetId)
      );
      const expectedValue =
        expectation.expectedValue !== undefined
          ? resolveExpectedTermValue(expectation.expectedValue, bindings, sample.inputBindings)
          : undefined;
      const expected =
        expectedValue !== undefined
          ? `attr_changed(${expectation.attribute}=${serializeCanonicalJson(expectedValue)})`
          : `attr_changed(${expectation.attribute})`;

      if (change === undefined) {
        return {
          ok: false,
          expected,
          observed: `attrsChanged=${serializeCanonicalJson(sample.stateDiff.attrsChanged)}`
        };
      }
      if (
        expectedValue !== undefined &&
        serializeCanonicalJson(change.nextValue) !== serializeCanonicalJson(expectedValue)
      ) {
        return {
          ok: false,
          expected,
          observed: `attr_changed(${expectation.attribute}=${serializeCanonicalJson(change.nextValue ?? null)})`
        };
      }
      return {
        ok: true,
        expected,
        observed: `attr_changed(${expectation.attribute}=${serializeCanonicalJson(change.nextValue ?? null)})`
      };
    }

    case "node_removed": {
      const resolvedTarget = substituteTerm(expectation.target, bindings);
      const targetId = resolvedTarget.kind === "nodeId" ? resolvedTarget.nodeId : sample.targetNodeId;
      const ok = targetId !== undefined && sample.stateDiff.nodesRemoved.includes(targetId);
      return {
        ok,
        expected: `node_removed(${targetId ?? "$target"})`,
        observed: `nodesRemoved=${serializeCanonicalJson(sample.stateDiff.nodesRemoved)}`
      };
    }

    case "node_added": {
      if (sample.stateDiff.nodesAdded.length === 0) {
        return { ok: false, expected: "node_added(>=1)", observed: "nodesAdded=[]" };
      }
      if (expectation.nodePattern === undefined) {
        return {
          ok: true,
          expected: "node_added(>=1)",
          observed: `nodesAdded=${String(sample.stateDiff.nodesAdded.length)}`
        };
      }

      const addedVar = expectation.nodeVar ?? "$added";
      const patternMatched = sample.stateDiff.nodesAdded.some((addedNodeId) => {
        const extendedBindings: Bindings = {
          ...bindings,
          [addedVar]: { kind: "nodeId", nodeId: addedNodeId }
        };
        const substituted = substituteAtom(expectation.nodePattern as FactAtom, extendedBindings);
        return sample.afterObservations.some(
          (obs) =>
            obs.truth === "true" &&
            obs.predicate === substituted.predicate &&
            obs.args.length === substituted.args.length &&
            obs.args.every((arg, index) => {
              const targetArg = substituted.args[index];
              return targetArg !== undefined && factTermsEqual(arg, targetArg);
            })
        );
      });
      return {
        ok: patternMatched,
        expected: `node_added(${expectation.nodePattern.predicate})`,
        observed: `nodesAdded=${serializeCanonicalJson(sample.stateDiff.nodesAdded)}`
      };
    }

    case "data_returned": {
      const data = sample.stateDiff.dataReturned;
      if (data === undefined) {
        return {
          ok: false,
          expected: `data_returned(${expectation.key ?? "*"})`,
          observed: "dataReturned=undefined"
        };
      }
      if (expectation.key !== undefined) {
        const hasKey =
          typeof data === "object" &&
          data !== null &&
          !Array.isArray(data) &&
          Object.hasOwn(data, expectation.key);
        return {
          ok: hasKey,
          expected: `data_returned(${expectation.key})`,
          observed: serializeCanonicalJson(data)
        };
      }
      return { ok: true, expected: "data_returned(*)", observed: serializeCanonicalJson(data) };
    }

    case "fact": {
      const substituted = substituteAtom(expectation.atom, bindings);
      const expectedTruth = expectation.truth ?? "true";
      const matchingObs = sample.afterObservations.filter(
        (obs) =>
          obs.predicate === substituted.predicate &&
          obs.args.length === substituted.args.length &&
          obs.args.every((arg, index) => {
            const targetArg = substituted.args[index];
            if (targetArg === undefined) return false;
            if (targetArg.kind === "variable") {
              const resolved = resolveExpectedTermValue(targetArg, bindings, sample.inputBindings);
              if (resolved === undefined) return true;
              return arg.kind === "literal" && arg.value === resolved;
            }
            return factTermsEqual(arg, targetArg);
          })
      );

      const ok =
        expectedTruth === "unknown"
          ? matchingObs.every((obs) => obs.truth === "unknown")
          : matchingObs.some((obs) => obs.truth === expectedTruth);

      return {
        ok,
        expected: `fact(${substituted.predicate}=${expectedTruth})`,
        observed:
          matchingObs.length > 0
            ? `matched=${matchingObs.map((obs) => `${obs.predicate}:${obs.truth}`).join(",")}`
            : `absent(${substituted.predicate})`
      };
    }
  }
}
