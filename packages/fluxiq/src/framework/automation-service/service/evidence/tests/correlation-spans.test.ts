import { describe, expect, it } from "vitest";
import type { NormalizedTimeline } from "../../../../../runtime/recording/normalization/index.ts";
import { createTaskProposalModelFromMiningRun } from "../../../../../runtime/recording/policy-model.ts";
import type { EvidenceFact, EvidenceObservation, SignalMiningResult } from "../../../mining/index.ts";
import { correlationObservations, createCorrelationClaim, createStateActionCorrelations } from "../index.ts";

// t1131 finding 15: what is stored of the state around a recording's actions grows with how often that state changed,
// and every action still has every value that was true before it.

const ACTIONS = 200;
const VALUES = 1_000;

/** Every action has its own checkpoint of every value; one value, the "label3", is written anew at each action. */
function recorded(): { timeline: NormalizedTimeline; actions: NormalizedTimeline["timeline"] } {
  const entries: unknown[] = [];
  for (let at = 0; at < ACTIONS; at += 1) {
    const values = Object.fromEntries(Array.from({ length: VALUES }, (_, index) => [`field.label${index}`, { value: index === 3 ? `turn ${at}` : `value ${index}`, type: "string", observedAt: at }]));
    entries.push({ id: `c${at}`, type: "state_checkpoint", monotonicOffsetMs: at * 10, state: { namespaces: { ns: { values } } } });
    entries.push({ id: `a${at}`, type: "action", monotonicOffsetMs: at * 10 + 5 });
    entries.push({ id: `d${at}`, type: "state_delta", monotonicOffsetMs: at * 10 + 7, deltas: [{ namespace: "ns", path: "field.label3", change: "changed", previous: { value: `turn ${at}`, type: "string" }, current: { value: `turn ${at + 1}`, type: "string" } }] });
  }
  const timeline = { recordingId: "r", normalizedTimelineId: "n", timeline: entries } as unknown as NormalizedTimeline;
  return { timeline, actions: timeline.timeline.filter((entry) => entry.type === "action") };
}

describe("the state before each action of a long recording", () => {
  it("t1131 finding 15: a value that holds through many actions is stored once, with the first and the last of them", () => {
    const { timeline, actions } = recorded();
    const correlations = createStateActionCorrelations("m", timeline, actions, new Map());
    const before = correlations.filter((correlation) => correlation.relation === "present_before_action");
    expect(before).toHaveLength(VALUES + ACTIONS - 1);
    expect(correlations.filter((correlation) => correlation.relation === "changed_after_action")).toHaveLength(ACTIONS);
    for (const at of [0, 1, 99, ACTIONS - 1]) {
      const held = before.filter((correlation) => Number(correlation.metadata?.fromAction) <= at && at <= Number(correlation.metadata?.throughAction));
      expect(new Set(held.map((correlation) => correlation.statePath)).size).toBe(VALUES);
      expect(held).toHaveLength(VALUES);
      expect(held.find((correlation) => correlation.statePath === "ns.field.label3")?.before).toMatchObject({ value: `turn ${at}` });
    }
    const whole = before.find((correlation) => correlation.statePath === "ns.field.label8");
    expect([whole?.actionEntryId, whole?.metadata?.throughActionEntryId]).toEqual(["a0", `a${ACTIONS - 1}`]);
  });

  it("t1131 finding 15: each observation is named by the claims it bears on, and every action's step still asks for its most telling values", () => {
    const { timeline, actions } = recorded();
    const correlations = createStateActionCorrelations("m", timeline, actions, new Map());
    const facts = timeline.timeline.filter((entry) => entry.type === "state_delta" || entry.type === "action").map((entry) => ({ factId: `fact.${entry.id}`, offsetMs: entry.monotonicOffsetMs, source: { layer: "normalized_timeline", artifactId: "n", entryId: entry.id } }) as unknown as EvidenceFact);
    const observations = facts.map((fact) => ({
      observationId: `obs.${fact.factId}`, factIds: [fact.factId], title: fact.factId,
      ...(String(fact.source.entryId).startsWith("d") ? { kind: "state_changed", subject: { type: "state", statePath: "ns.field.label3" } } : { kind: "action_performed", subject: { type: "action", outputId: "output.press" } })
    }) as unknown as EvidenceObservation);
    const observationsOf = correlationObservations(facts, observations);
    const claims = correlations.map((correlation, index) => createCorrelationClaim("m", timeline, correlation, index, observationsOf));
    expect(claims.reduce((named, claim) => named + claim.observationIds.length, 0)).toBeLessThan(ACTIONS * 3);
    expect(claims.find((claim) => claim.claimType === "action_effect")?.observationIds).toEqual(["obs.fact.d0"]);

    const model = createTaskProposalModelFromMiningRun({
      schemaVersion: "0.1", miningRunId: "m", normalizedTimelineId: "n", facts, observations, claims, issues: [], generatedAt: 1, actionEffects: [], conditionCandidates: [],
      windows: actions.map((action) => ({ id: `w.${action.id}`, kind: "immediate_post_action", actionEntryId: action.id, startOffsetMs: 0, endOffsetMs: 1, sourceEvidence: [] }))
    } as unknown as SignalMiningResult, "task.t");
    expect(model.actionClusters).toHaveLength(ACTIONS);
    for (const cluster of [model.actionClusters[0]!, model.actionClusters[120]!, model.actionClusters.at(-1)!]) {
      expect(cluster.positiveRequirements.map((condition) => "signalPath" in condition ? condition.signalPath : "")).toEqual(["ns.field.label0", "ns.field.label1", "ns.field.label10"]);
    }
  }, 60_000);
});
