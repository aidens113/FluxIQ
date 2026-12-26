import type { ExtractDataGoalSpec } from "@fluxiq/contracts/connections";
import { defineEnvironment, z, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import { FLUXIQ_GLOBAL_MODEL_V0, FLUXIQ_GLOBAL_MODEL_V1 } from "../../global-model/index.ts";
import { compilePlainEnglishGoal } from "../../goal-compiler/index.ts";
import { extractRatings } from "../../grounding/index.ts";
import { runStratifiedInference } from "../../inference/index.ts";
import { compileKnowledgeBase } from "../../knowledge-base/index.ts";
import { evaluateGoalSatisfaction, extractAndShapeRecords } from "../../planner/index.ts";
import { ingestEnvironmentView } from "../../working-memory/index.ts";

const TEST_ENV = defineEnvironment({
  id: "test-extraction-optional-columns-env",
  title: "Optional Columns Extraction Test Env",
  runtime: "neutral",
  attributes: {
    role: { weight: 3, compare: "exact" },
    label: { weight: 3, compare: "text" }
  },
  identity: { idFrom: ["role", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    activate: { description: "Activate control.", params: z.object({}), returns: "view" }
  },
  guidance: { instructions: "Evaluate extracted records neutrally." },
  words: { view: "screen", node: "item" }
});

function buildContext(view: EnvironmentView = { settled: true, nodes: [] }) {
  const kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V0], TEST_ENV);
  const workingMemory = ingestEnvironmentView({
    environment: TEST_ENV,
    view,
    lexicon: kb.lexicon,
    viewSequence: 0,
    observedAtMs: 1_000
  });
  const inferenceState = runStratifiedInference({ kb, workingMemory });
  return { kb, workingMemory, inferenceState };
}

describe("embedded record field extraction and absent optional metadata columns", () => {
  it("extracts title/company/location from 80 SchoolSpring-shaped rows and achieves with salary/url null", () => {
    const { kb, workingMemory, inferenceState } = buildContext();
    const page1 = Array.from({ length: 40 }, (_, i) => ({
      title:
        i === 0
          ? "2027-2028 High School Math Teacher · Equality Charter School · Bronx, New York"
          : `2027-2028 Educator Role ${String(i + 1)} · Equality Charter School ${String(i + 1)} · Bronx, New York`
    }));
    const page2 = Array.from({ length: 40 }, (_, i) => ({
      title: `2027-2028 Specialist Role ${String(i + 41)} · Harbor Academy ${String(i + 41)} · Austin, TX`
    }));

    const goal: ExtractDataGoalSpec = {
      id: "english.extract_records",
      kind: "extract_data",
      fields: ["title", "company", "location", "salary", "url"],
      extraction: { batchLimit: 2 }
    };

    const shaped = extractAndShapeRecords({
      goal,
      payloads: [{ rows: page1, coverage: { more: true } }, { rows: page2, coverage: { more: true } }],
      inferenceState,
      kb
    });

    expect(shaped.filteredRows).toHaveLength(80);
    expect(shaped.rows[0]).toEqual({
      title: "2027-2028 High School Math Teacher",
      company: "Equality Charter School",
      location: "Bronx, New York",
      salary: null,
      url: null
    });
    expect(shaped.rows[40]).toEqual({
      title: "2027-2028 Specialist Role 41",
      company: "Harbor Academy 41",
      location: "Austin, TX",
      salary: null,
      url: null
    });
    expect(shaped.missingRequiredFields).toEqual(["salary", "url"]);

    // Page 1 keeps searching while batchLimit is not yet reached.
    const afterPage1 = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: page1, coverage: { more: true } }],
      { batchesRead: 1, distinctPagesRead: 1, hasNextBatchControl: true }
    );
    expect(afterPage1.truth).toBe("unknown");

    // Exhausting batchLimit achieves instead of refuting and throwing away all 80 rows.
    const afterPage2 = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: page1, coverage: { more: true } }, { rows: page2, coverage: { more: true } }],
      { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: true }
    );
    expect(afterPage2.truth).toBe("true");
    expect(afterPage2.details).toContain("Extracted 80 row(s)");
    expect(afterPage2.details).toContain("absent optional column(s): salary, url");

    // Natural-language compiled extract goal also achieves with absent optional metadata.
    const v1Kb = compileKnowledgeBase([FLUXIQ_GLOBAL_MODEL_V1], TEST_ENV);
    const compiled = compilePlainEnglishGoal({
      text: "Go through the first 2 pages of results and return a table with columns title, company, location, salary, and url.",
      kb: v1Kb
    });
    expect(compiled.ok).toBe(true);
    if (compiled.ok && compiled.goal.kind === "extract_data") {
      const compiledEval = evaluateGoalSatisfaction(
        compiled.goal,
        inferenceState,
        workingMemory,
        [{ rows: page1 }, { rows: page2 }],
        { batchesRead: 2, distinctPagesRead: 2, hasNextBatchControl: true }
      );
      expect(compiledEval.truth).toBe("true");
      expect(compiledEval.details).toContain("salary");
      expect(compiledEval.details).toContain("url");
    }
  });

  it("extracts company, location, and salary from multi-paragraph, all_lines, and delimited variants", () => {
    const { kb, inferenceState, workingMemory } = buildContext();
    const goal: ExtractDataGoalSpec = {
      id: "job-variants",
      kind: "extract_data",
      fields: ["title", "company", "location", "salary", "url"],
      extraction: { batchLimit: 1 }
    };
    const rows = [
      {
        title: "Senior Backend Engineer",
        p_1: "Northstar Labs",
        p_2: "Remote",
        p_3: "$73,000 - $110,000"
      },
      {
        title: "Platform Lead",
        p_1: "Hybrid | Horizon Systems",
        p_2: "120K-215K"
      },
      {
        title: "Clinic Coordinator",
        p_1: "In-Office - Meadow Health Group",
        p_2: "$25/hr"
      },
      {
        all_lines: "2027-2028 High School Math Teacher · Equality Charter School · Bronx, New York · USD $120,000"
      }
    ];

    const shaped = extractAndShapeRecords({ goal, payloads: [{ rows }], inferenceState, kb });
    expect(shaped.rows).toEqual([
      {
        title: "Senior Backend Engineer",
        company: "Northstar Labs",
        location: "Remote",
        salary: "$73,000 - $110,000",
        url: null
      },
      {
        title: "Platform Lead",
        company: "Horizon Systems",
        location: "Hybrid",
        salary: "120K-215K",
        url: null
      },
      {
        title: "Clinic Coordinator",
        company: "Meadow Health Group",
        location: "In-Office",
        salary: "$25/hr",
        url: null
      },
      {
        title: "2027-2028 High School Math Teacher",
        company: "Equality Charter School",
        location: "Bronx, New York",
        salary: "USD $120,000",
        url: null
      }
    ]);

    // Sparse optional column (e.g. 1/4 rows publish salary) also achieves cleanly.
    const sparseRows = [
      { title: "Job 1", company: "Acme School", location: "Bronx, New York", p_1: "$80,000 - $95,000" },
      { title: "Job 2", company: "Beta School", location: "Austin, TX" },
      { title: "Job 3", company: "Gamma School", location: "Chicago, IL" },
      { title: "Job 4", company: "Delta School", location: "Seattle, WA" }
    ];
    const sparseEval = evaluateGoalSatisfaction(
      goal,
      inferenceState,
      workingMemory,
      [{ rows: sparseRows, coverage: { more: false } }],
      { batchesRead: 1, distinctPagesRead: 1, hasNextBatchControl: false, hasUnreadListOnCurrentView: false }
    );
    expect(sparseEval.truth).toBe("true");
    expect(sparseEval.details).toContain("absent optional column(s): url");
    expect(sparseEval.details).toContain("sparse optional column(s): salary");
  });

  it("extracts Jenson USA-shaped brand, price, and rating, passes filters, and returns achieved", () => {
    const { kb, workingMemory, inferenceState } = buildContext();
    const goal: ExtractDataGoalSpec = {
      id: "jenson-tires",
      kind: "extract_data",
      fields: ["title", "brand", "price", "rating", "url"],
      filter: {
        kind: "and",
        exprs: [
          { kind: "predicate", field: "rating", operator: "gte", value: { kind: "literal", value: 4 } },
          { kind: "predicate", field: "price", operator: "gte", value: { kind: "literal", value: 30 } },
          { kind: "predicate", field: "price", operator: "lte", value: { kind: "literal", value: 120 } }
        ]
      },
      extraction: { batchLimit: 2 }
    };

    const alignedPayloads = [
      {
        rows: [
          {
            title: "Maxxis Assegai 27.5 Trail Tire",
            price: "$69.00",
            "aria-label": "4.8 out of 5 stars"
          },
          {
            title: "Budget Tube",
            price: "$9.00",
            "aria-label": "4.5 stars"
          },
          {
            title: "Low Rated Tire",
            price: "$55.00",
            "aria-label": "3.2/5"
          }
        ],
        coverage: { more: false }
      }
    ];

    const shapedAligned = extractAndShapeRecords({ goal, payloads: alignedPayloads, inferenceState, kb });
    expect(shapedAligned.rows).toHaveLength(1);
    expect(shapedAligned.rows[0]).toMatchObject({
      title: "Maxxis Assegai 27.5 Trail Tire",
      brand: "Maxxis",
      price: "$69.00",
      url: null
    });
    expect(String(shapedAligned.rows[0]?.rating)).toContain("4.8");

    const alignedEval = evaluateGoalSatisfaction(goal, inferenceState, workingMemory, alignedPayloads, {
      batchesRead: 2,
      distinctPagesRead: 2,
      hasNextBatchControl: false,
      hasUnreadListOnCurrentView: false
    });
    expect(alignedEval.truth).toBe("true");
    expect(alignedEval.details).toContain("absent optional column(s): url");

    // Prose-embedded rating (unaligned long aria-label) returns numeric 4.8 and passes rating >= 4.
    const prosePayloads = [
      {
        rows: [
          {
            title: "Maxxis Assegai 27.5 Trail Tire",
            price: 69,
            "aria-label": "Rated 4.8 out of 5 stars based on 142 customer reviews"
          },
          {
            title: "Continental Kryptotal Tire",
            price: 75,
            details: "Average score 4.7/5"
          },
          {
            title: "Schwalbe Magic Mary",
            price: 82,
            details: "Customer review: 4.5 stars"
          }
        ],
        coverage: { more: false }
      }
    ];

    const shapedProse = extractAndShapeRecords({ goal, payloads: prosePayloads, inferenceState, kb });
    expect(shapedProse.rows).toHaveLength(3);
    expect(shapedProse.rows.map((r) => ({ title: r.title, brand: r.brand, price: r.price, url: r.url }))).toEqual([
      { title: "Maxxis Assegai 27.5 Trail Tire", brand: "Maxxis", price: 69, url: null },
      { title: "Continental Kryptotal Tire", brand: "Continental", price: 75, url: null },
      { title: "Schwalbe Magic Mary", brand: "Schwalbe", price: 82, url: null }
    ]);
    expect(shapedProse.rows.map((r) => extractRatings(String(r.rating))[0]?.value)).toEqual([4.8, 4.7, 4.5]);
  });

  it("extracts Audio Advice-shaped brand and model without fabricating brand on invalid titles or salary on bare prices", () => {
    const { kb, workingMemory, inferenceState } = buildContext();
    const goal: ExtractDataGoalSpec = {
      id: "audio-advice",
      kind: "extract_data",
      fields: ["title", "brand", "model", "price", "url"],
      extraction: { batchLimit: 1 }
    };
    const payloads = [
      {
        rows: [{ title: "Ortofon 2M Series Screws", price: "$5.99" }],
        coverage: { more: false }
      }
    ];

    const shaped = extractAndShapeRecords({ goal, payloads, inferenceState, kb });
    expect(shaped.rows).toEqual([
      {
        title: "Ortofon 2M Series Screws",
        brand: "Ortofon",
        model: "Ortofon 2M Series Screws",
        price: "$5.99",
        url: null
      }
    ]);
    expect(
      evaluateGoalSatisfaction(goal, inferenceState, workingMemory, payloads, {
        batchesRead: 1,
        distinctPagesRead: 1,
        hasNextBatchControl: false,
        hasUnreadListOnCurrentView: false
      }).truth
    ).toBe("true");

    // Guard against fabricating brand from single-word titles or leading years, and salary from bare prices.
    const guardShaped = extractAndShapeRecords({
      goal: { kind: "extract_data", fields: ["title", "brand", "salary"] },
      payloads: [
        {
          rows: [
            { title: "Screws", price: "$5.99" },
            { title: "2027-2028 High School Math Teacher", price: "$69.00" }
          ]
        }
      ],
      inferenceState,
      kb
    });
    expect(guardShaped.rows).toEqual([
      { title: "Screws", brand: null, salary: null },
      { title: "2027-2028 High School Math Teacher", brand: null, salary: null }
    ]);
  });

  it("keeps refutation strict for 0 rows, missing primary title, missing filter fields, missing non-optional fields, and explicit minFieldCoverage", () => {
    const { workingMemory, inferenceState } = buildContext();
    const exhaustedState = {
      batchesRead: 2,
      distinctPagesRead: 2,
      hasNextBatchControl: false,
      hasUnreadListOnCurrentView: false
    };

    // 1. 0 extracted records.
    expect(
      evaluateGoalSatisfaction(
        { id: "zero-rows", kind: "extract_data", fields: ["title", "salary", "url"], extraction: { batchLimit: 2 } },
        inferenceState,
        workingMemory,
        [{ rows: [], coverage: { more: false } }],
        exhaustedState
      ).truth
    ).toBe("false");

    // 2. Missing primary identity field (`title`).
    expect(
      evaluateGoalSatisfaction(
        { id: "missing-title", kind: "extract_data", fields: ["title", "price", "url"], extraction: { batchLimit: 2 } },
        inferenceState,
        workingMemory,
        [{ rows: [{ price: "$19.99" }], coverage: { more: false } }],
        exhaustedState
      ).truth
    ).toBe("false");

    // 3. Missing field explicitly constrained in `goal.filter` (even if normally optional metadata like `rating` or `salary`).
    expect(
      evaluateGoalSatisfaction(
        {
          id: "missing-filter-rating",
          kind: "extract_data",
          fields: ["title", "price", "rating"],
          filter: { kind: "predicate", field: "rating", operator: "gte", value: { kind: "literal", value: 4 } },
          extraction: { batchLimit: 2 }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item A", price: "$50.00" }], coverage: { more: false } }],
        exhaustedState
      ).truth
    ).toBe("false");

    // 4. Missing non-optional field (`price`).
    expect(
      evaluateGoalSatisfaction(
        { id: "missing-price", kind: "extract_data", fields: ["title", "price", "url"], extraction: { batchLimit: 2 } },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Item A" }], coverage: { more: false } }],
        exhaustedState
      ).truth
    ).toBe("false");

    // 5. Explicit strict minFieldCoverage overrides optional-metadata forgiveness.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "strict-coverage",
          kind: "extract_data",
          fields: ["title", "salary"],
          extraction: { batchLimit: 2, minFieldCoverage: 1 }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Teacher A" }], coverage: { more: false } }],
        exhaustedState
      ).truth
    ).toBe("false");

    // 6. Filter on `salary` with 0 matching rows refutes cleanly instead of forgiving absent `salary`.
    expect(
      evaluateGoalSatisfaction(
        {
          id: "missing-filter-salary",
          kind: "extract_data",
          fields: ["title", "company", "salary"],
          filter: { kind: "predicate", field: "salary", operator: "gte", value: { kind: "literal", value: 100000 } },
          extraction: { batchLimit: 2 }
        },
        inferenceState,
        workingMemory,
        [{ rows: [{ title: "Math Teacher · Equality Charter School · Bronx, New York" }], coverage: { more: false } }],
        exhaustedState
      ).truth
    ).toBe("false");
  });
});
