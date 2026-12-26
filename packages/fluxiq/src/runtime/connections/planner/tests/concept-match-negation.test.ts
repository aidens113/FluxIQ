import { describe, expect, it } from "vitest";
import type { ExtractDataGoalSpec } from "@fluxiq/contracts/connections";
import { evaluateGoalPredicateValue } from "../constraints.ts";
import { extractAndShapeRecords } from "../extraction-engine.ts";
import { evaluateConceptMatchAcrossTexts } from "../extraction-field-match.ts";

describe("planner/concept-match-negation", () => {
  it("rejects rehearsal, aborted, failed, cancelled, planned, and negated clauses", () => {
    const concept = "landed on the Moon";

    const rejectedExamples = [
      "Dress rehearsal for first lunar landing; flew LM to within 15.6 km of Moon",
      "Third landing attempt aborted in transit to the Moon; looped around the Moon.",
      "Did not land on the Moon.",
      "Didn't land on the Moon.",
      "Landing was not completed.",
      "Landing wasn't achieved.",
      "Crews were not landed on the surface.",
      "Crews weren't landed on the surface.",
      "Never landed on the surface.",
      "No landing occurred during the orbital flight.",
      "Orbited without landing.",
      "Failed to land due to guidance anomaly.",
      "Unable to land at the primary site.",
      "Not flown; lunar landing cancelled.",
      "Landing canceled after budget review.",
      "Landing abort triggered before touchdown.",
      "Unsuccessful landing at target zone.",
      "Landing scrubbed due to weather.",
      "Incomplete landing sequence.",
      "Practice lunar landing in Earth orbit.",
      "Simulated 15.6 km landing approach.",
      "Simulation of lunar landing descent.",
      "Mock landing exercise.",
      "Dry run for lunar landing.",
      "Attempted landing in polar crater.",
      "Planned lunar landing for next decade.",
      "Proposed landing site survey.",
      "Intended landing trajectory.",
      "Scheduled landing window."
    ];

    for (const example of rejectedExamples) {
      expect(evaluateConceptMatchAcrossTexts([example], concept), example).toBe(false);
    }
  });

  it("selects only the exact affirmative landing missions from a mixed mission summary set", () => {
    const missions = [
      { id: "Mission 7", summary: "First crewed flight; Earth-orbit test of command module." },
      { id: "Mission 8", summary: "First crewed flight to the Moon; ten lunar orbits." },
      { id: "Mission 9", summary: "Earth-orbit test of landing module; no lunar landing." },
      { id: "Mission 10", summary: "Dress rehearsal for first lunar landing; flew LM to within 15.6 km of Moon." },
      { id: "Mission 11", summary: "First landing, in Tranquility Base. Surface EVA time: 2h 31m." },
      { id: "Mission 12", summary: "Second lunar landing, pinpoint touchdown in Ocean of Storms. EVA: 7h 45m." },
      { id: "Mission 13", summary: "Third landing attempt aborted in transit to the Moon; looped around the Moon." },
      { id: "Mission 14", summary: "Third lunar landing, at Fra Mauro highlands. EVA: 9h 22m." },
      { id: "Mission 15", summary: "Fourth lunar landing, at Hadley-Apennine; first rover. EVA: 18h 35m." },
      { id: "Mission 16", summary: "Fifth lunar landing, in Descartes Highlands. EVA: 20h 14m." },
      { id: "Mission 17", summary: "Sixth and final lunar landing, at Taurus-Littrow. EVA: 22h 04m." },
      { id: "Mission 18", summary: "Planned lunar landing; cancelled before flight." }
    ];

    const matched = missions
      .filter((row) => evaluateConceptMatchAcrossTexts([row.id, row.summary], "landed on the Moon"))
      .map((row) => row.id);

    expect(matched).toEqual([
      "Mission 11",
      "Mission 12",
      "Mission 14",
      "Mission 15",
      "Mission 16",
      "Mission 17"
    ]);
  });

  it("preserves affirmative clauses even when another clause in the same text is negated or counter-factual", () => {
    expect(
      evaluateConceptMatchAcrossTexts(
        ["First landing, in Tranquility Base. Surface EVA time: 2h 31m. No issues occurred."],
        "landed on the Moon"
      )
    ).toBe(true);

    expect(
      evaluateConceptMatchAcrossTexts(
        ["Dry run completed yesterday. Deployed to production today."],
        "deployed to production"
      )
    ).toBe(true);

    expect(
      evaluateConceptMatchAcrossTexts(
        ["Initial attempt failed; deployed cleanly on second rollout."],
        "deployed to production"
      )
    ).toBe(true);

    // Multi-column records still match when all required lemmas appear in clean clauses.
    expect(evaluateConceptMatchAcrossTexts(["Lunar", "First landing"], "lunar landing")).toBe(true);
    expect(evaluateConceptMatchAcrossTexts(["Lunar", "Landing attempt aborted"], "lunar landing")).toBe(false);

    // Later explicit negation retracts the negated concept, while non-counterfactual "tests" passes.
    expect(
      evaluateConceptMatchAcrossTexts(["Prepared for lunar landing; did not land."], "landed on the Moon")
    ).toBe(false);
    expect(
      evaluateConceptMatchAcrossTexts(["Build passed all tests."], "passed builds")
    ).toBe(true);
  });

  it("does not disqualify cues that are explicitly requested by the target concept", () => {
    expect(
      evaluateConceptMatchAcrossTexts(["Deployment aborted due to timeout."], "aborted deployments")
    ).toBe(true);
    expect(
      evaluateConceptMatchAcrossTexts(["Abort triggered on deployment pipeline."], "aborted deployments")
    ).toBe(true);
    // An unrequested negation cue still disqualifies the clause.
    expect(
      evaluateConceptMatchAcrossTexts(["Deployment was not aborted."], "aborted deployments")
    ).toBe(false);

    expect(
      evaluateConceptMatchAcrossTexts(["3 tests failed in nightly suite."], "failed tests")
    ).toBe(true);
    expect(
      evaluateConceptMatchAcrossTexts(["Test failed with network failure."], "failed tests")
    ).toBe(true);
    expect(
      evaluateConceptMatchAcrossTexts(["No tests failed in nightly suite."], "failed tests")
    ).toBe(false);

    expect(
      evaluateConceptMatchAcrossTexts(["Order canceled by customer."], "cancelled orders")
    ).toBe(true);
    expect(
      evaluateConceptMatchAcrossTexts(["Dry run migration completed."], "dry run migrations")
    ).toBe(true);
    expect(
      evaluateConceptMatchAcrossTexts(["Planned maintenance window on Sunday."], "planned maintenance")
    ).toBe(true);
    expect(
      evaluateConceptMatchAcrossTexts(["Planned maintenance was cancelled."], "planned maintenance")
    ).toBe(false);
  });

  it("does not split clauses on decimal points inside counter-factual sentences", () => {
    expect(
      evaluateConceptMatchAcrossTexts(["v2.0 release cancelled after regression."], "released software")
    ).toBe(false);
    expect(
      evaluateConceptMatchAcrossTexts(["Attempted 1.5 hour deployment."], "deployed to staging")
    ).toBe(false);
  });

  it("rejects verbatim negated and counter-factual substrings in evaluateGoalPredicateValue", () => {
    const pred = { operator: "matches_concept" as const };

    expect(evaluateGoalPredicateValue(pred, "Never landed on the Moon", "landed on the Moon")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Did not deploy to production", "deploy to production")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Didn't deploy to production", "deploy to production")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Aborted deployment to staging", "deployment to staging")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Failed to deploy to production", "deploy to production")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Planned lunar landing; cancelled before flight.", "lunar landing")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Prepared for lunar landing; did not land.", "lunar landing")).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Deployment was not aborted.", "aborted")).toBe(false);

    // Subtype matching must also ignore lemmas from negated/counter-factual clauses.
    const isSubtypeOf = (child: string, ancestor: string) =>
      child === ancestor || (child === "land" && ancestor === "touchdown");
    expect(evaluateGoalPredicateValue(pred, "Never landed on the Moon", "touchdown", isSubtypeOf)).toBe(false);
    expect(evaluateGoalPredicateValue(pred, "Landed on the Moon successfully", "touchdown", isSubtypeOf)).toBe(true);

    // Affirmative clauses (and explicitly requested counter-factual concepts) still match.
    expect(evaluateGoalPredicateValue(pred, "Landed on the Moon successfully", "landed on the Moon")).toBe(true);
    expect(evaluateGoalPredicateValue(pred, "Landed on the Moon. No issues occurred.", "landed on the Moon")).toBe(true);
    expect(
      evaluateGoalPredicateValue(pred, "Dry run completed yesterday. Deployed to production today.", "deployed to production")
    ).toBe(true);
    expect(evaluateGoalPredicateValue(pred, "Deployment aborted due to timeout.", "Deployment aborted")).toBe(true);
  });

  it("filters out verbatim negated strings in extractAndShapeRecords with matches_concept", () => {
    const goal: ExtractDataGoalSpec = {
      id: "extract-moon-landings",
      kind: "extract_data",
      fields: ["mission", "notes"],
      filter: {
        kind: "predicate",
        field: "notes",
        operator: "matches_concept",
        value: { kind: "literal", value: "landed on the Moon" }
      }
    };

    const shaped = extractAndShapeRecords({
      goal,
      payloads: [
        {
          rows: [
            { mission: "M1", notes: "Never landed on the Moon" },
            { mission: "M2", notes: "Did not land on the Moon" },
            { mission: "M3", notes: "Aborted before it landed on the Moon" },
            { mission: "M4", notes: "Landed on the Moon successfully" },
            { mission: "M5", notes: "Landed on the Moon. No issues occurred." }
          ]
        }
      ]
    });

    expect(shaped.rows).toEqual([
      { mission: "M4", notes: "Landed on the Moon successfully" },
      { mission: "M5", notes: "Landed on the Moon. No issues occurred." }
    ]);

    const deployGoal: ExtractDataGoalSpec = {
      id: "extract-prod-deploys",
      kind: "extract_data",
      fields: ["release", "summary"],
      constraints: [
        {
          field: "summary",
          operator: "matches_concept",
          value: { kind: "literal", value: "deploy to production" }
        }
      ]
    };

    const deployShaped = extractAndShapeRecords({
      goal: deployGoal,
      payloads: [
        {
          rows: [
            { release: "v1", summary: "Did not deploy to production" },
            { release: "v2", summary: "Aborted deploy to production" },
            { release: "v3", summary: "Completed deploy to production cleanly" }
          ]
        }
      ]
    });

    expect(deployShaped.rows).toEqual([
      { release: "v3", summary: "Completed deploy to production cleanly" }
    ]);
  });
});
