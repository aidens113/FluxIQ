import type {
  FactTerm,
  MetricTrend,
  NodeAgencyKind,
  SymbolicObservation
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "./types.ts";

const DEFAULT_WINDOW_SIZE = 8;
const DEFAULT_STABLE_RATE_EPSILON = 1e-6;
const DEFAULT_STALL_WINDOW_MS = 1_000;
const ROUND_PRECISION = 1_000_000;
const MS_PER_SECOND = 1_000;
const CONTAINER_ROLES = new Set([
  "container", "dialog", "panel", "list", "region", "group", "room", "shelf", "modal", "drawer", "section", "frame"
]);

/** Execution metadata supplied when pushing a snapshot into the trend tracker. */
export type TrendActionMeta = {
  readonly actionId?: string;
  readonly targetNodeId?: string;
  /** True when no action was issued between the previous snapshot and this snapshot. */
  readonly isIdleTick?: boolean;
};

/** Declared target value and tolerance for emitting `converging_to` observations. */
export type MetricTargetSpec = {
  readonly nodeId: string;
  readonly metric: string;
  readonly targetValue: number;
  readonly tolerance: number;
};

/** Explicit node pair evaluated for `approaching` / `receding` observations. */
export type SpatialPairSpec = {
  readonly aNodeId: string;
  readonly bNodeId: string;
};

/** Active `(nodeId, metric)` pair monitored for `stalled` detection. */
export type ActiveMetricSpec = {
  readonly nodeId: string;
  readonly metric: string;
};

/** Analysis parameters controlling derivative trends, convergence, stalling, and spatial pairs. */
export type TrendAnalysisOptions = {
  readonly stableRateEpsilon?: number;
  readonly stallWindowMs?: number;
  readonly convergenceTargets?: readonly MetricTargetSpec[];
  readonly activeMetrics?: readonly ActiveMetricSpec[];
  readonly spatialPairs?: readonly SpatialPairSpec[];
};

/** Constructor options for `createObservationTrendTracker`. */
export type TrendTrackerOptions = TrendAnalysisOptions & {
  readonly windowSize?: number;
};

/** Bounded snapshot ring-buffer tracker for metric derivatives, spatial approach, stalls, and node agency. */
export type ObservationTrendTracker = {
  readonly windowSize: number;
  readonly size: () => number;
  readonly clear: () => void;
  readonly record: (
    state: WorkingMemoryState,
    meta?: TrendActionMeta,
    analysisOverrides?: TrendAnalysisOptions
  ) => readonly SymbolicObservation[];
  readonly analyze: (overrides?: TrendAnalysisOptions) => readonly SymbolicObservation[];
  readonly classifyAgency: (nodeId: string) => NodeAgencyKind;
  readonly classifyAllAgencies: () => ReadonlyMap<string, NodeAgencyKind>;
};

type ScalarSample = { readonly value: number; readonly unit: string; readonly observedAtMs: number; readonly frameId?: string };
type SpatialPoseSample = { readonly components: readonly number[]; readonly unit: string; readonly frameId: string; readonly observedAtMs: number };
type TrackerEntry = {
  readonly state: WorkingMemoryState;
  readonly isIdleTransition: boolean;
  readonly targetNodeId?: string;
  readonly scalars: ReadonlyMap<string, ReadonlyMap<string, ScalarSample>>;
  readonly poses: ReadonlyMap<string, SpatialPoseSample>;
};

function roundFinite(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * ROUND_PRECISION) / ROUND_PRECISION;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isPlainRecord(value: JsonValue | undefined): value is Readonly<Record<string, JsonValue>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseSpatialVectorFromJson(
  value: JsonValue
): { readonly components: readonly number[]; readonly unit: string; readonly frameId: string } | undefined {
  if (typeof value === "string") {
    if (!value.startsWith("{") || !value.includes('"kind":"spatial_vector"')) return undefined;
    return parseSpatialVectorFromJson(JSON.parse(value) as JsonValue);
  }
  if (!isPlainRecord(value) || value.kind !== "spatial_vector") return undefined;
  if (!Array.isArray(value.components) || value.components.length === 0) return undefined;
  if (typeof value.unit !== "string" || value.unit.length === 0) return undefined;
  if (typeof value.frameId !== "string" || value.frameId.length === 0) return undefined;
  const components: number[] = [];
  for (const item of value.components) {
    if (typeof item !== "number" || !Number.isFinite(item)) return undefined;
    components.push(item);
  }
  return { components, unit: value.unit, frameId: value.frameId };
}

function parseSpatialPoseFromNode(node: WorkingMemoryNodeSnapshot, observedAtMs: number): SpatialPoseSample | undefined {
  for (const attrName of Object.keys(node.attributes).sort(compareCodeUnits)) {
    const raw = node.attributes[attrName];
    if (raw === undefined) continue;
    const vector = parseSpatialVectorFromJson(raw);
    if (vector !== undefined) {
      return { components: vector.components, unit: vector.unit, frameId: vector.frameId, observedAtMs };
    }
  }
  const { posX, posY, posZ, frameId, unit } = node.attributes;
  if (
    typeof posX === "number" && Number.isFinite(posX) &&
    typeof posY === "number" && Number.isFinite(posY) &&
    typeof frameId === "string" && frameId.length > 0
  ) {
    const components = typeof posZ === "number" && Number.isFinite(posZ) ? [posX, posY, posZ] : [posX, posY];
    return { components, unit: typeof unit === "string" && unit.length > 0 ? unit : "unitless", frameId, observedAtMs };
  }
  return undefined;
}

function parseScalarMetric(raw: JsonValue, observedAtMs: number, frameId: string | undefined): ScalarSample | undefined {
  const withFrame = (value: number, unit: string): ScalarSample => ({
    value,
    unit,
    observedAtMs,
    ...(frameId !== undefined ? { frameId } : {})
  });
  if (typeof raw === "number" && Number.isFinite(raw)) return withFrame(raw, "unitless");
  if (!isPlainRecord(raw)) return undefined;
  if (
    raw.kind === "unit_quantity" &&
    typeof raw.canonicalValue === "number" && Number.isFinite(raw.canonicalValue) &&
    typeof raw.canonicalUnit === "string" && raw.canonicalUnit.length > 0
  ) {
    return withFrame(raw.canonicalValue, raw.canonicalUnit);
  }
  if (
    typeof raw.value === "number" && Number.isFinite(raw.value) &&
    typeof raw.unit === "string" && raw.unit.length > 0
  ) {
    return withFrame(raw.value, raw.unit);
  }
  return undefined;
}

function buildTrackerEntry(state: WorkingMemoryState, meta: TrendActionMeta | undefined, hasPrevious: boolean): TrackerEntry {
  const actionId = meta?.actionId ?? state.diffFromPrevious?.actionId;
  const targetNodeId = meta?.targetNodeId ?? state.diffFromPrevious?.targetNodeId;
  const isIdleTransition =
    hasPrevious && (meta?.isIdleTick === true || (meta?.isIdleTick !== false && actionId === undefined));

  const scalars = new Map<string, Map<string, ScalarSample>>();
  const poses = new Map<string, SpatialPoseSample>();

  for (const nodeId of [...state.nodes.keys()].sort(compareCodeUnits)) {
    const node = state.nodes.get(nodeId);
    if (node === undefined) continue;
    const pose = parseSpatialPoseFromNode(node, state.observedAtMs);
    if (pose !== undefined) poses.set(nodeId, pose);
    const frameId = typeof node.attributes.frameId === "string" && node.attributes.frameId.length > 0 ? node.attributes.frameId : pose?.frameId;
    const nodeScalars = new Map<string, ScalarSample>();
    for (const attrName of Object.keys(node.attributes).sort(compareCodeUnits)) {
      if (attrName === "posX" || attrName === "posY" || attrName === "posZ" || attrName === "depthOrder") continue;
      const raw = node.attributes[attrName];
      const sample = raw !== undefined ? parseScalarMetric(raw, state.observedAtMs, frameId) : undefined;
      if (sample !== undefined) nodeScalars.set(attrName, sample);
    }
    if (nodeScalars.size > 0) scalars.set(nodeId, nodeScalars);
  }

  for (const obs of state.observationsByPredicate.get("metric_value") ?? []) {
    if (obs.truth !== "true") continue;
    const [nodeArg, metricArg, valArg, unitArg] = obs.args;
    if (nodeArg?.kind !== "nodeId" || metricArg?.kind !== "literal" || typeof metricArg.value !== "string") continue;
    if (valArg?.kind !== "literal" || typeof valArg.value !== "number" || !Number.isFinite(valArg.value)) continue;
    const unit = unitArg?.kind === "literal" && typeof unitArg.value === "string" && unitArg.value.length > 0 ? unitArg.value : "unitless";
    let nodeScalars = scalars.get(nodeArg.nodeId);
    if (nodeScalars === undefined) {
      nodeScalars = new Map<string, ScalarSample>();
      scalars.set(nodeArg.nodeId, nodeScalars);
    }
    nodeScalars.set(metricArg.value, { value: valArg.value, unit, observedAtMs: state.observedAtMs });
  }

  return { state, isIdleTransition, ...(targetNodeId !== undefined ? { targetNodeId } : {}), scalars, poses };
}

function takeTrailingCompatibleScalars(series: readonly ScalarSample[]): readonly ScalarSample[] {
  const latest = series[series.length - 1];
  if (latest === undefined) return [];
  let startIndex = series.length - 1;
  while (startIndex > 0) {
    const candidate = series[startIndex - 1]!;
    const next = series[startIndex]!;
    if (candidate.unit !== latest.unit || candidate.frameId !== latest.frameId || next.observedAtMs < candidate.observedAtMs) break;
    startIndex -= 1;
  }
  return series.slice(startIndex);
}

function classifyTrendFromValues(
  samples: readonly { readonly value: number; readonly observedAtMs: number }[],
  epsilon: number
): { readonly trend: MetricTrend; readonly ratePerSec?: number; readonly windowMs: number; readonly stableSinceMs?: number } {
  if (samples.length < 2) return { trend: "unknown", windowMs: 0 };
  let hasPos = false;
  let hasNeg = false;
  let validSegments = 0;
  let stableSinceMs: number | undefined;
  for (let i = 0; i < samples.length - 1; i += 1) {
    const left = samples[i]!;
    const right = samples[i + 1]!;
    const dtMs = right.observedAtMs - left.observedAtMs;
    if (dtMs <= 0) continue;
    validSegments += 1;
    const slope = ((right.value - left.value) * MS_PER_SECOND) / dtMs;
    if (slope > epsilon) {
      hasPos = true;
      stableSinceMs = undefined;
    } else if (slope < -epsilon) {
      hasNeg = true;
      stableSinceMs = undefined;
    } else if (stableSinceMs === undefined) {
      stableSinceMs = left.observedAtMs;
    }
  }
  const first = samples[0]!;
  const latest = samples[samples.length - 1]!;
  const totalDtMs = latest.observedAtMs - first.observedAtMs;
  if (validSegments === 0 || totalDtMs <= 0) return { trend: "unknown", windowMs: 0 };
  const trend: MetricTrend = hasPos && hasNeg ? "oscillating" : hasPos ? "increasing" : hasNeg ? "decreasing" : "stable";
  return {
    trend,
    ratePerSec: roundFinite(((latest.value - first.value) * MS_PER_SECOND) / totalDtMs),
    windowMs: totalDtMs,
    ...(stableSinceMs !== undefined ? { stableSinceMs } : {})
  };
}

function euclideanDistance(left: readonly number[], right: readonly number[]): number {
  let sumSq = 0;
  for (let i = 0; i < left.length; i += 1) {
    const delta = (right[i] ?? 0) - (left[i] ?? 0);
    sumSq += delta * delta;
  }
  return Math.sqrt(sumSq);
}

function nodeAttributesDiffer(prev: WorkingMemoryNodeSnapshot, curr: WorkingMemoryNodeSnapshot): boolean {
  const prevKeys = Object.keys(prev.attributes).sort(compareCodeUnits);
  const currKeys = Object.keys(curr.attributes).sort(compareCodeUnits);
  if (prevKeys.length !== currKeys.length) return true;
  for (let i = 0; i < prevKeys.length; i += 1) {
    const key = prevKeys[i]!;
    if (key !== currKeys[i] || JSON.stringify(prev.attributes[key]) !== JSON.stringify(curr.attributes[key])) return true;
  }
  return false;
}

/**
 * Creates a bounded snapshot ring-buffer tracker deterministically emitting
 * `metric_rate`, `metric_trend`, `approaching`, `receding`, `converging_to`, `stalled`,
 * and exogenous-drift-aware `node_agency` symbolic observations.
 */
export function createObservationTrendTracker(
  windowSize: number = DEFAULT_WINDOW_SIZE,
  baseOptions: Omit<TrendTrackerOptions, "windowSize"> = {}
): ObservationTrendTracker {
  if (!Number.isInteger(windowSize) || windowSize < 1) {
    throw new RangeError(`Observation trend tracker windowSize must be an integer >= 1 (received ${String(windowSize)}).`);
  }

  const ring: TrackerEntry[] = [];
  const exogenousDriftNodes = new Set<string>();

  function classifyNode(nodeId: string, node: WorkingMemoryNodeSnapshot | undefined): NodeAgencyKind {
    if (exogenousDriftNodes.has(nodeId)) return "dynamic_agent";
    if (node === undefined) return "passive_indicator";
    const roleAttr = typeof node.attributes.role === "string" ? node.attributes.role.trim().toLowerCase() : undefined;
    if (node.childIds.length > 0 || (roleAttr !== undefined && CONTAINER_ROLES.has(roleAttr))) return "container";
    return node.actions.length > 0 ? "interactive_control" : "passive_indicator";
  }

  function analyze(overrides?: TrendAnalysisOptions): readonly SymbolicObservation[] {
    const latest = ring[ring.length - 1];
    if (latest === undefined) return [];
    const epsilon = overrides?.stableRateEpsilon ?? baseOptions.stableRateEpsilon ?? DEFAULT_STABLE_RATE_EPSILON;
    const stallWindowMs = overrides?.stallWindowMs ?? baseOptions.stallWindowMs ?? DEFAULT_STALL_WINDOW_MS;
    const convergenceTargets = overrides?.convergenceTargets ?? baseOptions.convergenceTargets ?? [];
    const activeMetrics = overrides?.activeMetrics ?? baseOptions.activeMetrics ?? [];
    const spatialPairs = overrides?.spatialPairs ?? baseOptions.spatialPairs;

    const observations: SymbolicObservation[] = [];
    let seq = 0;
    const emit = (predicate: string, args: readonly FactTerm[], nodeId?: string): void => {
      observations.push({
        id: `trend_${String(latest.state.stepIndex)}_${String(seq)}`,
        predicate,
        args: [...args],
        truth: "true",
        stepIndex: latest.state.stepIndex,
        observedAtMs: latest.state.observedAtMs,
        ...(nodeId !== undefined ? { nodeId } : {}),
        evidenceGrade: "observed_fact",
        source: "working_memory.trends"
      });
      seq += 1;
    };

    const activeMetricKeys = new Set(activeMetrics.map((item) => `${item.nodeId}::${item.metric}`));
    const actedTargetNodes = new Set<string>();
    for (const entry of ring) {
      if (entry.targetNodeId !== undefined && !entry.isIdleTransition) actedTargetNodes.add(entry.targetNodeId);
    }

    for (const nodeId of [...latest.state.nodes.keys()].sort(compareCodeUnits)) {
      emit("node_agency", [{ kind: "nodeId", nodeId }, { kind: "literal", value: classifyNode(nodeId, latest.state.nodes.get(nodeId)) }], nodeId);
    }

    const scalarSeriesMap = new Map<string, Map<string, ScalarSample[]>>();
    for (const entry of ring) {
      for (const [nodeId, nodeScalars] of entry.scalars.entries()) {
        if (!latest.state.nodes.has(nodeId)) continue;
        let metricMap = scalarSeriesMap.get(nodeId);
        if (metricMap === undefined) {
          metricMap = new Map<string, ScalarSample[]>();
          scalarSeriesMap.set(nodeId, metricMap);
        }
        for (const [metricName, sample] of nodeScalars.entries()) {
          const list = metricMap.get(metricName);
          if (list !== undefined) list.push(sample);
          else metricMap.set(metricName, [sample]);
        }
      }
    }

    for (const nodeId of [...scalarSeriesMap.keys()].sort(compareCodeUnits)) {
      const metricMap = scalarSeriesMap.get(nodeId)!;
      for (const metricName of [...metricMap.keys()].sort(compareCodeUnits)) {
        const compatible = takeTrailingCompatibleScalars(metricMap.get(metricName)!);
        const latestSample = compatible[compatible.length - 1];
        if (latestSample === undefined) continue;
        const stats = classifyTrendFromValues(compatible, epsilon);
        if (stats.ratePerSec !== undefined && stats.windowMs > 0) {
          emit("metric_rate", [
            { kind: "nodeId", nodeId },
            { kind: "literal", value: metricName },
            { kind: "literal", value: stats.ratePerSec },
            { kind: "literal", value: latestSample.unit },
            { kind: "literal", value: stats.windowMs }
          ], nodeId);
        }
        emit("metric_trend", [{ kind: "nodeId", nodeId }, { kind: "literal", value: metricName }, { kind: "literal", value: stats.trend }], nodeId);
        const isMonitored = activeMetricKeys.has(`${nodeId}::${metricName}`) || (activeMetricKeys.size === 0 && actedTargetNodes.has(nodeId));
        if (isMonitored && stats.stableSinceMs !== undefined && latestSample.observedAtMs - stats.stableSinceMs >= stallWindowMs) {
          emit("stalled", [{ kind: "nodeId", nodeId }, { kind: "literal", value: metricName }, { kind: "literal", value: stats.stableSinceMs }], nodeId);
        }
      }
    }

    for (const target of convergenceTargets) {
      const rawSeries = scalarSeriesMap.get(target.nodeId)?.get(target.metric);
      if (rawSeries === undefined) continue;
      const compatible = takeTrailingCompatibleScalars(rawSeries);
      const latestSample = compatible[compatible.length - 1];
      if (latestSample === undefined) continue;
      const currentError = Math.abs(latestSample.value - target.targetValue);
      if (currentError <= target.tolerance) {
        emit("converging_to", [
          { kind: "nodeId", nodeId: target.nodeId },
          { kind: "literal", value: target.metric },
          { kind: "literal", value: target.targetValue },
          { kind: "literal", value: target.tolerance },
          { kind: "literal", value: 0 }
        ], target.nodeId);
        continue;
      }
      const errorStats = classifyTrendFromValues(
        compatible.map((s) => ({ value: Math.abs(s.value - target.targetValue), observedAtMs: s.observedAtMs })),
        epsilon
      );
      if (errorStats.trend === "decreasing" && errorStats.ratePerSec !== undefined && errorStats.ratePerSec < 0) {
        const ratePerMs = -errorStats.ratePerSec / MS_PER_SECOND;
        const etaMs = ratePerMs > 0 ? Math.max(0, Math.round(currentError / ratePerMs)) : undefined;
        emit("converging_to", [
          { kind: "nodeId", nodeId: target.nodeId },
          { kind: "literal", value: target.metric },
          { kind: "literal", value: target.targetValue },
          { kind: "literal", value: target.tolerance },
          ...(etaMs !== undefined ? [{ kind: "literal" as const, value: etaMs }] : [])
        ], target.nodeId);
      }
    }

    const pairCandidates: SpatialPairSpec[] = [];
    if (spatialPairs !== undefined) {
      pairCandidates.push(...spatialPairs);
    } else {
      const poseIds = [...latest.poses.keys()].sort(compareCodeUnits);
      for (let i = 0; i < poseIds.length; i += 1) {
        const a = latest.poses.get(poseIds[i]!)!;
        for (let j = i + 1; j < poseIds.length; j += 1) {
          const b = latest.poses.get(poseIds[j]!)!;
          if (a.frameId === b.frameId && a.unit === b.unit && a.components.length === b.components.length) {
            pairCandidates.push({ aNodeId: poseIds[i]!, bNodeId: poseIds[j]! });
          }
        }
      }
    }

    for (const pair of pairCandidates) {
      const latestA = latest.poses.get(pair.aNodeId);
      const latestB = latest.poses.get(pair.bNodeId);
      if (latestA === undefined || latestB === undefined) continue;
      if (latestA.frameId !== latestB.frameId || latestA.unit !== latestB.unit || latestA.components.length !== latestB.components.length) continue;
      const distSeries: Array<{ readonly value: number; readonly observedAtMs: number }> = [];
      for (let idx = ring.length - 1; idx >= 0; idx -= 1) {
        const poseA = ring[idx]!.poses.get(pair.aNodeId);
        const poseB = ring[idx]!.poses.get(pair.bNodeId);
        if (
          poseA === undefined || poseB === undefined ||
          poseA.frameId !== latestA.frameId || poseB.frameId !== latestA.frameId ||
          poseA.unit !== latestA.unit || poseB.unit !== latestA.unit ||
          poseA.components.length !== latestA.components.length || poseB.components.length !== latestA.components.length
        ) break;
        distSeries.unshift({ value: euclideanDistance(poseA.components, poseB.components), observedAtMs: ring[idx]!.state.observedAtMs });
      }
      if (distSeries.length < 2) continue;
      const distStats = classifyTrendFromValues(distSeries, epsilon);
      const lastDist = distSeries[distSeries.length - 1]!.value;
      if (distStats.trend === "decreasing") {
        const args: FactTerm[] = [{ kind: "nodeId", nodeId: pair.aNodeId }, { kind: "nodeId", nodeId: pair.bNodeId }, { kind: "literal", value: latestA.frameId }];
        if (distStats.ratePerSec !== undefined && distStats.ratePerSec < 0 && lastDist > 0) {
          args.push({ kind: "literal", value: Math.max(0, Math.round(lastDist / (-distStats.ratePerSec / MS_PER_SECOND))) });
        }
        emit("approaching", args, pair.aNodeId);
      } else if (distStats.trend === "increasing") {
        emit("receding", [{ kind: "nodeId", nodeId: pair.aNodeId }, { kind: "nodeId", nodeId: pair.bNodeId }, { kind: "literal", value: latestA.frameId }], pair.aNodeId);
      }
    }
    return observations;
  }

  return {
    windowSize,
    size: () => ring.length,
    clear: () => {
      ring.length = 0;
      exogenousDriftNodes.clear();
    },
    record: (state, meta, analysisOverrides) => {
      const previous = ring[ring.length - 1];
      const entry = buildTrackerEntry(state, meta, previous !== undefined);
      if (previous !== undefined && entry.isIdleTransition) {
        for (const [nodeId, currentNode] of entry.state.nodes.entries()) {
          const prevNode = previous.state.nodes.get(nodeId);
          if (prevNode !== undefined && nodeAttributesDiffer(prevNode, currentNode)) exogenousDriftNodes.add(nodeId);
        }
      }
      ring.push(entry);
      while (ring.length > windowSize) ring.shift();
      return analyze(analysisOverrides);
    },
    analyze,
    classifyAgency: (nodeId) => classifyNode(nodeId, ring[ring.length - 1]?.state.nodes.get(nodeId)),
    classifyAllAgencies: () => {
      const result = new Map<string, NodeAgencyKind>();
      const latest = ring[ring.length - 1];
      if (latest !== undefined) {
        for (const nodeId of [...latest.state.nodes.keys()].sort(compareCodeUnits)) {
          result.set(nodeId, classifyNode(nodeId, latest.state.nodes.get(nodeId)));
        }
      }
      return result;
    }
  };
}
