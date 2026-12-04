import type { JsonObject } from "../../../../core/index.ts";
import { safeSegment } from "../../../persistence/program-state/storage.ts";
import type { StateDelta, StateElementDescriptor, StateElementKind, StateValue } from "../../../../flows/authoring/model/index.ts";
import type { EvidenceClaim, EvidenceFact, EvidenceObservation, StateActionCorrelation } from "../../mining/index.ts";
import type { NormalizedTimeline } from "../../../../runtime/recording/normalization/index.ts";
import type { AutomationStudioStateElementKindReader } from "../../nodes/index.ts";
import { uniqueStrings } from "../collections.ts";
import { compactJsonObject } from "../compact-json.ts";
import { formatStatePath, readableStatePath } from "./text.ts";
import { descriptorForStateValue, isValuableStateElement, prioritizedStateValuesForAction, stateElementPriority } from "./state-elements.ts";

// State observed around a recorded action, and the claims drawn from it: what
// was already true before the action, what changed after it, and how much
// weight a single recording earns. Every valuable state value before an action
// and every delta in its window is kept, most telling first: evidence is never
// dropped by count, and a model sees it only through the token allowance.
//
// **A value that held through several actions is stored once**, with the first action it was true before and the last
// (`metadata.throughActionEntryId`): which actions lie between is the timeline's order, and which checkpoints show it is
// the timeline too. So what is stored grows with how often the recorded state changed, not with its size times the
// number of actions, and the claims name the span by the actions' own order (`fromAction`, `throughAction`).

type Holding = { correlation: StateActionCorrelation; same: string };

export function createStateActionCorrelations(
  miningRunId: string,
  timeline: NormalizedTimeline,
  actions: NormalizedTimeline["timeline"],
  descriptors: Map<string, StateElementDescriptor>,
  readKind?: AutomationStudioStateElementKindReader
): StateActionCorrelation[] {
  const correlations: StateActionCorrelation[] = [];
  const checkpoints = inTimeOrder(timeline, "state_checkpoint");
  const stateDeltas = inTimeOrder(timeline, "state_delta");
  const lastOffsetMs = timeline.timeline[timeline.timeline.length - 1]?.monotonicOffsetMs;
  let holding = new Map<string, Holding>();
  let shown = -1;
  actions.forEach((action, actionIndex) => {
    const previousAction = actions[actionIndex - 1];
    const nextAction = actions[actionIndex + 1];
    const windowStartOffsetMs = previousAction?.monotonicOffsetMs ?? 0;
    const windowEndOffsetMs = nextAction?.monotonicOffsetMs ?? lastOffsetMs ?? action.monotonicOffsetMs;
    const checkpointIndex = latestAt(checkpoints, action.monotonicOffsetMs);
    const checkpoint = checkpoints[checkpointIndex];
    if (checkpointIndex !== shown && checkpoint?.type === "state_checkpoint") {
      shown = checkpointIndex;
      const next = new Map<string, Holding>();
      let index = 0;
      for (const [statePath, stateValue] of prioritizedStateValuesForAction(checkpoint.state, descriptors, readKind)) {
        const descriptor = descriptorForStateValue(statePath, stateValue, descriptors, readKind);
        index += 1;
        const same = JSON.stringify([descriptor, stateValueToJson({ ...stateValue, observedAt: 0 })]);
        const held = holding.get(statePath);
        if (held?.same === same) {
          next.set(statePath, held);
          continue;
        }
        const correlation: StateActionCorrelation = {
          schemaVersion: "0.1",
          correlationId: `corr.${safeSegment(timeline.recordingId)}.${safeSegment(action.id)}.before.${index}`,
          miningRunId,
          recordingId: timeline.recordingId,
          normalizedTimelineId: timeline.normalizedTimelineId,
          actionEntryId: action.id,
          statePath,
          relation: descriptor.kind === "enabled" && stateValue.value === true ? "became_enabled_before_action" : "present_before_action",
          elementKind: descriptor.kind,
          descriptor,
          before: stateValueToJson(stateValue),
          timing: {
            beforeMs: Math.max(0, action.monotonicOffsetMs - checkpoint.monotonicOffsetMs),
            windowStartOffsetMs,
            actionOffsetMs: action.monotonicOffsetMs,
            windowEndOffsetMs
          },
          support: [
            { layer: "normalized_timeline", artifactId: timeline.normalizedTimelineId, entryId: checkpoint.id, signalPath: statePath },
            { layer: "normalized_timeline", artifactId: timeline.normalizedTimelineId, entryId: action.id }
          ],
          metadata: { priority: stateElementPriority(statePath, stateValue, descriptors, readKind), fromAction: actionIndex, throughAction: actionIndex, throughActionEntryId: action.id }
        };
        correlations.push(correlation);
        next.set(statePath, { correlation, same });
      }
      // What held until the action before this one ends there; what still holds goes on.
      for (const [statePath, held] of holding) if (next.get(statePath) !== held) holdThrough(held, actions, actionIndex - 1);
      holding = next;
    }
    for (let at = latestAt(stateDeltas, action.monotonicOffsetMs, true) + 1; at < stateDeltas.length && stateDeltas[at]!.monotonicOffsetMs <= windowEndOffsetMs; at += 1) {
      const deltaEntry = stateDeltas[at]!;
      if (deltaEntry.type !== "state_delta") continue;
      deltaEntry.deltas.forEach((delta, deltaIndex) => {
        const statePath = formatStatePath(delta.namespace, delta.path);
        const stateValue = delta.current ?? delta.previous;
        if (!stateValue || !isValuableStateElement(statePath, stateValue, descriptors, readKind)) return;
        const descriptor = descriptorForStateValue(statePath, stateValue, descriptors, readKind);
        correlations.push({
          schemaVersion: "0.1",
          correlationId: `corr.${safeSegment(timeline.recordingId)}.${safeSegment(action.id)}.after.${safeSegment(deltaEntry.id)}.${safeSegment(statePath)}.${deltaIndex + 1}`,
          miningRunId,
          recordingId: timeline.recordingId,
          normalizedTimelineId: timeline.normalizedTimelineId,
          actionEntryId: action.id,
          statePath,
          relation: correlationRelationForDelta(delta, descriptor.kind),
          elementKind: descriptor.kind,
          descriptor,
          ...(delta.previous ? { before: stateValueToJson(delta.previous) } : {}),
          ...(delta.current ? { after: stateValueToJson(delta.current) } : {}),
          timing: {
            afterMs: Math.max(0, deltaEntry.monotonicOffsetMs - action.monotonicOffsetMs),
            windowStartOffsetMs,
            actionOffsetMs: action.monotonicOffsetMs,
            windowEndOffsetMs
          },
          support: [
            { layer: "normalized_timeline", artifactId: timeline.normalizedTimelineId, entryId: action.id },
            { layer: "normalized_timeline", artifactId: timeline.normalizedTimelineId, entryId: deltaEntry.id, signalPath: statePath }
          ]
        });
      });
    }
  });
  for (const held of holding.values()) holdThrough(held, actions, actions.length - 1);
  return correlations;
}

/** Says the last action a value held before. */
function holdThrough(held: Holding, actions: NormalizedTimeline["timeline"], actionIndex: number): void {
  const last = actions[actionIndex];
  if (last) held.correlation.metadata = { ...held.correlation.metadata, throughAction: actionIndex, throughActionEntryId: last.id };
}

/** The timeline's entries of one type, earliest first; entries at one time keep their order. */
function inTimeOrder(timeline: NormalizedTimeline, type: NormalizedTimeline["timeline"][number]["type"]): NormalizedTimeline["timeline"] {
  return timeline.timeline.filter((entry) => entry.type === type).sort((left, right) => left.monotonicOffsetMs - right.monotonicOffsetMs);
}

/** The index of the last entry at or before `offsetMs` (`before`: strictly before it), -1 where none is. Entries are in time order. */
function latestAt(entries: NormalizedTimeline["timeline"], offsetMs: number, before = false): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const at = entries[middle]!.monotonicOffsetMs;
    if (before ? at < offsetMs : at <= offsetMs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function correlationRelationForDelta(delta: StateDelta, kind: StateElementKind): StateActionCorrelation["relation"] {
  if (delta.change === "added") return "appeared_after_action";
  if (delta.change === "removed") return "disappeared_after_action";
  if (kind === "visibility" && delta.current?.value === true) return "became_visible_after_action";
  return "changed_after_action";
}

export function stateValueToJson(value: StateValue): JsonObject {
  return compactJsonObject({
    type: value.type,
    value: value.value,
    observedAt: value.observedAt,
    ...(value.sourceId !== undefined ? { sourceId: value.sourceId } : {}),
    ...(value.volatility !== undefined ? { volatility: value.volatility } : {}),
    ...(value.semanticRole !== undefined ? { semanticRole: value.semanticRole } : {}),
    ...(value.metadata !== undefined ? { metadata: value.metadata } : {})
  });
}

export function confidenceForCorrelation(correlation: StateActionCorrelation): number {
  if (correlation.relation === "changed_after_action" || correlation.relation === "appeared_after_action" || correlation.relation === "became_visible_after_action") return 0.68;
  if (correlation.elementKind === "static_id" || correlation.elementKind === "selector" || correlation.elementKind === "label" || correlation.elementKind === "text") return 0.58;
  return 0.5;
}

/** Which observations a claim rests on, found by what changed and when; see `correlationObservations`. */
export type CorrelationObservations = (correlation: StateActionCorrelation) => EvidenceObservation[];

/**
 * The observations each correlation rests on: for a change, the one that saw that change; for a value already there, the
 * change before its action that last set it. So each observation is named by the claims it bears on, and a path that
 * changes all recording long is not named whole by every claim about it.
 */
export function correlationObservations(facts: readonly EvidenceFact[], observations: readonly EvidenceObservation[]): CorrelationObservations {
  const factOf = new Map(facts.map((fact) => [fact.factId, fact]));
  const byEntry = new Map<string, EvidenceObservation[]>();
  const byPath = new Map<string, Array<{ offsetMs: number; observation: EvidenceObservation }>>();
  for (const observation of observations) {
    const statePath = observation.subject?.statePath;
    const fact = factOf.get(observation.factIds[0] ?? "");
    if (statePath === undefined || fact === undefined) continue;
    appendTo(byEntry, JSON.stringify([fact.source.entryId, statePath]), observation);
    appendTo(byPath, statePath, { offsetMs: fact.offsetMs, observation });
  }
  for (const seen of byPath.values()) seen.sort((left, right) => left.offsetMs - right.offsetMs);
  return (correlation) => {
    if (isAfterAction(correlation)) return byEntry.get(JSON.stringify([correlation.support[1]?.entryId, correlation.statePath])) ?? [];
    const before = (byPath.get(correlation.statePath) ?? []);
    let found: EvidenceObservation | undefined;
    let low = 0;
    let high = before.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (before[middle]!.offsetMs <= correlation.timing.actionOffsetMs) {
        found = before[middle]!.observation;
        low = middle + 1;
      } else high = middle;
    }
    return found ? [found] : [];
  };
}

function appendTo<T>(lists: Map<string, T[]>, key: string, value: T): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
}

function isAfterAction(correlation: StateActionCorrelation): boolean {
  return correlation.relation.includes("after") || correlation.relation === "changed_between_actions";
}

export function createCorrelationClaim(
  miningRunId: string,
  timeline: NormalizedTimeline,
  correlation: StateActionCorrelation,
  index: number,
  observationsOf: CorrelationObservations
): EvidenceClaim {
  const relatedObservations = observationsOf(correlation);
  const isAfter = isAfterAction(correlation);
  const label = correlation.descriptor?.label ?? readableStatePath(correlation.statePath);
  return {
    schemaVersion: "0.1",
    claimId: `claim.${safeSegment(timeline.recordingId)}.correlation.${index + 1}`,
    miningRunId,
    recordingId: timeline.recordingId,
    normalizedTimelineId: timeline.normalizedTimelineId,
    claimType: isAfter ? "action_effect" : "candidate_condition",
    title: isAfter ? `${label} changed after action` : `${label} was present before action`,
    summary: isAfter
      ? `${label} ${correlation.relation.replace(/_/g, " ")} within ${correlation.timing.afterMs ?? 0}ms after the action.`
      : `${label} was observed before the action and may identify context, readiness, or the action target.`,
    observationIds: relatedObservations.map((observation) => observation.observationId),
    factIds: uniqueStrings(relatedObservations.flatMap((observation) => observation.factIds)),
    statement: {
      subject: { kind: "action", entryId: correlation.actionEntryId, ...(isAfter ? {} : { fromAction: correlation.metadata?.fromAction ?? null, throughAction: correlation.metadata?.throughAction ?? null }) },
      relationship: correlation.relation,
      object: { kind: "state_element", signalPath: correlation.statePath, elementKind: correlation.elementKind }
    },
    confidence: { score: confidenceForCorrelation(correlation), basis: "Inferred from state timing around a recorded action.", sampleSize: 1 },
    sourceEvidence: [{ layer: "state_action_correlation", artifactId: correlation.correlationId, relationship: correlation.relation }, ...correlation.support],
    metadata: { correlationId: correlation.correlationId, ...(isAfter ? {} : { priority: correlation.metadata?.priority ?? 0 }) }
  };
}

export function createTransitionClaims(
  miningRunId: string,
  timeline: NormalizedTimeline,
  actions: NormalizedTimeline["timeline"],
  factsByEntryId: Map<string, EvidenceFact>,
  observationsByFactId: Map<string, EvidenceObservation[]>
): EvidenceClaim[] {
  return actions.slice(0, -1).map((entry, index) => {
    const next = actions[index + 1]!;
    const currentFact = factsByEntryId.get(entry.id);
    const nextFact = factsByEntryId.get(next.id);
    const currentObservation = currentFact ? observationsByFactId.get(currentFact.factId)?.[0] : undefined;
    const nextObservation = nextFact ? observationsByFactId.get(nextFact.factId)?.[0] : undefined;
    const gapMs = Math.max(0, next.monotonicOffsetMs - entry.monotonicOffsetMs);
    return {
      schemaVersion: "0.1",
      claimId: `claim.${safeSegment(timeline.recordingId)}.transition.${index + 1}`,
      miningRunId,
      recordingId: timeline.recordingId,
      normalizedTimelineId: timeline.normalizedTimelineId,
      claimType: gapMs >= 250 ? "wait" : "transition",
      title: gapMs >= 250 ? `Waited ${gapMs}ms before ${nextObservation?.title ?? next.id}` : `${currentObservation?.title ?? entry.id} led to ${nextObservation?.title ?? next.id}`,
      summary: `${nextObservation?.title ?? "Next action"} occurred ${gapMs}ms after ${currentObservation?.title ?? "the previous action"}.`,
      observationIds: uniqueStrings([currentObservation?.observationId ?? "", nextObservation?.observationId ?? ""]),
      factIds: uniqueStrings([currentFact?.factId ?? "", nextFact?.factId ?? ""]),
      statement: {
        subject: { kind: "observation", observationId: currentObservation?.observationId ?? null },
        relationship: gapMs >= 250 ? "followed_after_wait" : "followed_by",
        object: { kind: "observation", observationId: nextObservation?.observationId ?? null, waitMs: gapMs }
      },
      confidence: { score: 0.6, basis: "Observed ordering within one recording.", sampleSize: 1 },
      sourceEvidence: [
        { layer: "normalized_timeline", artifactId: timeline.normalizedTimelineId, entryId: entry.id },
        { layer: "normalized_timeline", artifactId: timeline.normalizedTimelineId, entryId: next.id }
      ]
    };
  });
}
