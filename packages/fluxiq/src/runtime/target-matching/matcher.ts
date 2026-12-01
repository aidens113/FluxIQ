import type { JsonObject, JsonValue } from "../../core/index.ts";
import type { ElementFingerprint, ElementFingerprintCandidate, ElementFingerprintContribution, ElementFingerprintScore, ElementFingerprintWeights, ElementFingerprintScoringOptions, ElementMatcher } from "./contracts.ts";
import type { TargetBounds as StateBounds, TargetMatchingSnapshot as StateSnapshot, TargetStateValue as StateValue, TargetVisualLayer as StateVisualLayer } from "./state-evidence.ts";
import { aggregateElementFingerprintScore } from "./aggregate.ts";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION, compareEnvironmentNodeAttribute, environmentNodeBoundsCloseness, normalizeEnvironmentNodeText, prepareEnvironmentNodeAttribute } from "./attribute-comparison/index.ts";

/** Neutral identity matcher. Browser fields remain opaque; domains register their own matcher. */
export const DEFAULT_ELEMENT_FINGERPRINT_WEIGHTS: ElementFingerprintWeights = {
  visibleText: 24,
  accessibleName: 24,
  label: 20,
  id: 26,
  testId: 28,
  automationId: 28,
  entityId: 24,
  statePath: 22,
  role: 10,
  entityKind: 8,
  queryPath: 13,
  bounds: 8,
  visibility: 4
};

export function createElementMatcher(options: { weights?: Partial<ElementFingerprintWeights> } = {}): ElementMatcher {
  const weights = { ...DEFAULT_ELEMENT_FINGERPRINT_WEIGHTS, ...(options.weights ?? {}) };
  return {
    weights,
    scoreCandidate: (fingerprint, candidate, scoringOptions) => scoreElementFingerprintCandidate(fingerprint, candidate, { weights, ...scoringOptions }),
    scoreCandidates: (fingerprint, candidates, scoringOptions) => scoreElementFingerprintCandidates(fingerprint, candidates, { weights, ...scoringOptions }),
    bestCandidate: (fingerprint, candidates, scoringOptions) => bestElementFingerprintCandidate(fingerprint, candidates, { weights, ...scoringOptions }),
    candidatesFromStateSnapshot
  };
}

export function scoreElementFingerprintCandidates(fingerprint: ElementFingerprint, candidates: ElementFingerprintCandidate[], options: ElementFingerprintScoringOptions = {}): ElementFingerprintScore[] {
  const minimum = options.minimumNormalizedScore ?? 0;
  return candidates
    .map((candidate) => scoreElementFingerprintCandidate(fingerprint, candidate, options))
    .filter((score) => score.normalizedScore >= minimum)
    .sort((left, right) => right.totalScore - left.totalScore || right.normalizedScore - left.normalizedScore || left.candidateId.localeCompare(right.candidateId));
}

export function bestElementFingerprintCandidate(fingerprint: ElementFingerprint, candidates: ElementFingerprintCandidate[], options: ElementFingerprintScoringOptions = {}): ElementFingerprintScore | null {
  return scoreElementFingerprintCandidates(fingerprint, candidates, options)[0] ?? null;
}

export function scoreElementFingerprintCandidate(fingerprint: ElementFingerprint, candidate: ElementFingerprintCandidate, options: ElementFingerprintScoringOptions = {}): ElementFingerprintScore {
  const weights = { ...DEFAULT_ELEMENT_FINGERPRINT_WEIGHTS, ...(options.weights ?? {}) };
  const positiveContributions: ElementFingerprintContribution[] = [];
  const negativeContributions: ElementFingerprintContribution[] = [];
  const matchedSignals: string[] = [];
  const failedSignals: string[] = [];
  let possibleScore = 0;

  const contribute = (signalPath: keyof ElementFingerprintWeights, similarity: number, reason: string, metadata?: JsonObject) => {
    const weight = weights[signalPath];
    possibleScore += weight;
    const score = round(weight * similarity);
    const contribution: ElementFingerprintContribution = { signalPath, score, weight, reason, ...(metadata ? { metadata } : {}) };
    if (score >= 0) {
      positiveContributions.push(contribution);
      if (similarity >= CALIBRATION.matchedAt) matchedSignals.push(signalPath);
    } else {
      negativeContributions.push(contribution);
      failedSignals.push(signalPath);
    }
  };

  compareSignal("visibleText", "text", fingerprint.visibleText, candidate.visibleText, contribute);
  compareSignal("accessibleName", "text", fingerprint.accessibleName, candidate.accessibleName, contribute);
  compareSignal("label", "text", fingerprint.label, candidate.label, contribute);
  compareSignal("id", "exact", fingerprint.id, candidate.id, contribute);
  compareSignal("testId", "exact", fingerprint.testId, candidate.testId, contribute);
  compareSignal("automationId", "exact", fingerprint.automationId, candidate.automationId, contribute);
  compareSignal("entityId", "exact", fingerprint.entityId, candidate.entityId, contribute);
  compareSignal("statePath", "exact", statePathKey(fingerprint.statePath), statePathKey(candidate.statePath), contribute);
  compareSignal("role", "loose", fingerprint.role, candidate.role, contribute);
  compareSignal("entityKind", "loose", fingerprint.entityKind, candidate.entityKind, contribute);
  compareSignal("queryPath", "path", fingerprint.queryPath, candidate.queryPath, contribute);
  compareBoundsSignal(fingerprint.bounds, candidate.bounds, contribute);
  if (candidate.isVisibleOnViewport === true) contribute("visibility", 1, "candidate is visible on the viewport");

  return aggregateElementFingerprintScore(candidate, positiveContributions, negativeContributions, matchedSignals, failedSignals, possibleScore, options.metadata);
}

export function candidatesFromStateSnapshot(snapshot: StateSnapshot, options: { includeHidden?: boolean } = {}): ElementFingerprintCandidate[] {
  const candidates = new Map<string, ElementFingerprintCandidate>();
  for (const frame of snapshot.presentation?.visualFrames ?? []) {
    for (const layer of frame.layers) {
      if (!options.includeHidden && "isVisibleOnViewport" in layer && layer.isVisibleOnViewport === false) continue;
      const candidate = candidateFromVisualLayer(layer, frame.id, snapshot.id);
      if (candidate) candidates.set(candidate.candidateId, candidate);
    }
  }
  for (const [namespace, stateNamespace] of Object.entries(snapshot.namespaces)) {
    for (const [path, value] of Object.entries(stateNamespace.values)) {
      const candidate = candidateFromStateValue(namespace, path, value, snapshot.id);
      if (candidate && !candidates.has(candidate.candidateId)) candidates.set(candidate.candidateId, candidate);
    }
  }
  return [...candidates.values()];
}

function candidateFromVisualLayer(layer: StateVisualLayer, visualFrameId: string, stateSnapshotId: string | undefined): ElementFingerprintCandidate | null {
  if (layer.kind === "image") return null;
  const metadata = layer.metadata ?? {};
  const anchor = "anchor" in layer ? layer.anchor : undefined;
  const entityId = readString(metadata.entityId) ?? (anchor?.type === "entity" ? anchor.entityId : undefined) ?? (anchor?.type === "element" ? anchor.elementId : undefined);
  const candidateId = entityId ?? readString(metadata.id) ?? readString(metadata.testId) ?? readString(metadata.automationId) ?? ("statePath" in layer ? layer.statePath : undefined) ?? `${visualFrameId}:${layer.id}`;
  return compactCandidate({
    candidateId,
    visualFrameId,
    visualLayerId: layer.id,
    visibleText: layer.kind === "text" ? layer.content : readString(metadata.visibleText),
    accessibleName: readString(metadata.accessibleName),
    label: "label" in layer ? layer.label : readString(metadata.label),
    id: readString(metadata.id),
    testId: readString(metadata.testId),
    automationId: readString(metadata.automationId),
    entityId,
    entityKind: readString(metadata.entityKind) ?? (anchor?.type === "entity" ? anchor.entityKind : undefined),
    role: readString(metadata.role),
    queryPath: readString(metadata.queryPath),
    statePath: "statePath" in layer ? layer.statePath : undefined,
    bounds: "bounds" in layer ? layer.bounds : undefined,
    isVisibleOnViewport: "isVisibleOnViewport" in layer ? layer.isVisibleOnViewport : undefined,
    metadata: { ...metadata, ...(stateSnapshotId ? { stateSnapshotId } : {}) }
  });
}

function candidateFromStateValue(namespace: string, path: string, value: StateValue, stateSnapshotId: string | undefined): ElementFingerprintCandidate | null {
  if (value.sensitive) return null;
  const metadata = value.metadata ?? {};
  const presentation = value.presentation;
  const statePath = { namespace, path };
  const label = presentation?.label ?? readString(metadata.label);
  const entityId = readString(metadata.entityId) ?? (presentation?.anchor?.type === "entity" ? presentation.anchor.entityId : undefined) ?? (presentation?.anchor?.type === "element" ? presentation.anchor.elementId : undefined);
  const visibleText = typeof value.value === "string" || typeof value.value === "number" || typeof value.value === "boolean" ? String(value.value) : readString(metadata.visibleText);
  if (!entityId && !label && !visibleText) return null;
  return compactCandidate({
    candidateId: entityId ?? `${namespace}.${path}`,
    visibleText,
    accessibleName: readString(metadata.accessibleName),
    label,
    id: readString(metadata.id),
    testId: readString(metadata.testId),
    automationId: readString(metadata.automationId),
    entityId,
    entityKind: readString(metadata.entityKind),
    role: value.semanticRole ?? readString(metadata.role),
    queryPath: readString(metadata.queryPath),
    statePath,
    metadata: { ...metadata, ...(stateSnapshotId ? { stateSnapshotId } : {}) }
  });
}

type Contribute = (signalPath: keyof ElementFingerprintWeights, similarity: number, reason: string, metadata?: JsonObject) => void;
type SignalCompare = "text" | "exact" | "loose" | "path";

// What each comparison reports. The similarities themselves, and what a
// candidate lacking a signal is charged (`CALIBRATION.absent`), are the
// environment node comparisons in `./attribute-comparison/`: Core has one
// implementation of every comparison, and this matcher maps its fields onto it.
// An identifier a candidate does not carry is charged far less than one that
// contradicts the recording: an absent id is a host that stopped emitting one,
// a contradicted id is the host naming a different control.
const SIGNAL_REASONS: Record<SignalCompare | "bounds", { absent: string; compared: string }> = {
  text: { absent: "candidate is missing text", compared: "text compared by normalized overlap" },
  exact: { absent: "candidate is missing stable identifier", compared: "stable identifier comparison" },
  loose: { absent: "candidate is missing semantic signal", compared: "semantic signal comparison" },
  path: { absent: "candidate is missing structural path", compared: "structural path comparison" },
  bounds: { absent: "candidate is missing bounds", compared: "bounds proximity comparison" }
};

function compareSignal(signalPath: keyof ElementFingerprintWeights, compare: SignalCompare, expectedValue: unknown, actualValue: unknown, contribute: Contribute): void {
  const expected = textSignal(expectedValue);
  if (expected === undefined || !prepareEnvironmentNodeAttribute(compare, expected)) return;
  const actual = textSignal(actualValue);
  const similarity = compareEnvironmentNodeAttribute(compare, expected, actual);
  if (similarity === null || actual === undefined) {
    contribute(signalPath, CALIBRATION.absent[compare], SIGNAL_REASONS[compare].absent);
    return;
  }
  if (compare === "text") {
    const reason = similarity >= CALIBRATION.text.exactAt ? "text matched exactly" : SIGNAL_REASONS.text.compared;
    contribute(signalPath, similarity, reason, { expected: normalizeEnvironmentNodeText(expected), actual: normalizeEnvironmentNodeText(actual) });
    return;
  }
  contribute(signalPath, similarity, SIGNAL_REASONS[compare].compared, { expected, actual });
}

function compareBoundsSignal(expectedValue: StateBounds | undefined, actualValue: StateBounds | undefined, contribute: Contribute): void {
  const expected = prepareEnvironmentNodeAttribute("bounds", expectedValue);
  if (expected?.compare !== "bounds") return;
  const actual = prepareEnvironmentNodeAttribute("bounds", actualValue);
  if (actual?.compare !== "bounds") {
    contribute("bounds", CALIBRATION.absent.bounds, SIGNAL_REASONS.bounds.absent);
    return;
  }
  const closeness = environmentNodeBoundsCloseness(expected.bounds, actual.bounds);
  contribute("bounds", closeness.similarity, SIGNAL_REASONS.bounds.compared, { distance: round(closeness.distance), sizeRatio: round(closeness.sizeRatio) });
}

function textSignal(value: unknown): string | undefined { return typeof value === "string" ? value : undefined; }
function round(value: number): number { return Math.round(value * 1_000) / 1_000; }
function statePathKey(value: ElementFingerprint["statePath"]): string | undefined { return typeof value === "string" ? value : value ? `${value.namespace}.${value.path}` : undefined; }

function readString(value: JsonValue | undefined): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function compactCandidate(value: Record<string, unknown>): ElementFingerprintCandidate {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as ElementFingerprintCandidate;
}
