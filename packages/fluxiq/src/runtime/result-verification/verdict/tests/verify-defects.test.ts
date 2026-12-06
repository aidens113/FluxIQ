import { describe, expect, it } from "vitest";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmProvider } from "../../../llm/index.ts";
import { automationStudioFlowLessJudge, type AutomationStudioFlowLessSummary } from "../../flow-less/index.ts";
import type { AutomationStudioRunResultSummary } from "../../contracts/index.ts";
import type { AutomationStudioResultEvidencePage } from "../../result-evidence/index.ts";
import { automationStudioResultVerdict, automationStudioResultVerdictFromDiagnosis, automationStudioResultVerifyDiagnosisDefects } from "../index.ts";

const baseSummary = (over: Partial<AutomationStudioRunResultSummary> = {}): AutomationStudioRunResultSummary => ({
  schemaVersion: "automation-studio.run-result-summary.v1",
  totalRecordCount: 2,
  totalRefusedCount: 0,
  totalRowsMissingRequired: 0,
  recordSetCount: 1,
  recordSets: [{
    datasetId: "answer.1",
    columns: ["title", "badge"],
    recordCount: 2,
    refusedCount: 0,
    columnsWithheld: false,
    rowsChecked: 2,
    rowsMissingRequired: 0,
    truncated: false,
    missingRequiredColumns: [],
    sampleRows: [
      { title: "Hearthside Select-A-Size", badge: "" },
      { title: "Plain Roll Pack", badge: "" }
    ]
  }],
  flowShape: [],
  withheld: false,
  resultEvidence: {
    pages: [{
      source: "read.1",
      step: "reader",
      position: 1,
      version: 1,
      kept: 2,
      rows: [],
      rowPreviews: [
        { index: 9, label: "Hearthside Select-A-Size" },
        { index: 11, label: "Hearthside Select-A-Size", markers: { badge: "Sponsored" } },
        { index: 12, label: "Plain Roll Pack" }
      ]
    }],
    coverage: [],
    working: [],
    looks: [],
    processing: {
      where: { field: "badge", absent: true },
      keptRows: [
        { title: "Hearthside Select-A-Size", badge: null },
        { title: "Plain Roll Pack", badge: null }
      ]
    }
  },
  ...over
});

describe("mechanical judge defect verification", () => {
  it("drops kept_not_asked and wrong_value defects whose row does not exist in keptRows and normalizes when 0 defects remain", () => {
    const summary = baseSummary();
    const diagnosis = {
      answersRequest: "no" as const,
      observed: "Sponsored ghost item was kept.",
      defects: [
        { kind: "kept_not_asked" as const, row: "Sponsored Ghost Brand", requestWords: "exclude sponsored" },
        { kind: "wrong_value" as const, row: "Nonexistent Roll", column: "title", value: "wrong", requestWords: "exact title" }
      ],
      explorationNeeded: false,
      patchNeeded: false
    };
    const checked = automationStudioResultVerifyDiagnosisDefects(diagnosis, summary);
    expect(checked.defects).toEqual([]);
    expect(checked.dropped.map((d) => d.reason)).toEqual(["not_in_kept_rows", "not_in_kept_rows"]);
    expect(automationStudioResultVerdictFromDiagnosis(diagnosis, summary)).toBe("unsure");
    expect(automationStudioResultVerdict({ summary, basis: "model", diagnosis }).verdict).toBe("unsure");

    // Mixed real + fake defect preserves the real one and strips only the fake one.
    const mixed = {
      ...diagnosis,
      defects: [
        ...diagnosis.defects,
        { kind: "kept_not_asked" as const, row: "Plain Roll Pack", requestWords: "select-a-size only" }
      ]
    };
    const verified = automationStudioResultVerdict({ summary, basis: "model", diagnosis: mixed });
    expect(verified.verdict).toBe("does_not_answer");
    expect(verified.repair?.judgement?.defects).toEqual([{ kind: "kept_not_asked", row: "Plain Roll Pack", requestWords: "select-a-size only" }]);
  });

  it("drops asked_missing defects when the named row already exists in keptRows/recordSets (including non-first column)", () => {
    const summary = baseSummary({
      recordSets: [{
        datasetId: "answer.lots",
        columns: ["lotId", "title", "price"],
        recordCount: 2,
        refusedCount: 0,
        columnsWithheld: false,
        rowsChecked: 2,
        rowsMissingRequired: 0,
        truncated: false,
        missingRequiredColumns: [],
        sampleRows: [
          { lotId: "lot-2", title: "Vintage Brass Lamp", price: "$45" },
          { lotId: "lot-7", title: "Oak Writing Desk", price: "$210" }
        ]
      }],
      resultEvidence: {
        pages: [],
        coverage: [],
        working: [],
        looks: [],
        processing: {
          keptRows: [
            { lotId: "lot-2", title: "Vintage Brass Lamp", price: "$45" },
            { lotId: "lot-7", title: "Oak Writing Desk", price: "$210" }
          ]
        }
      }
    });
    const diagnosis = {
      answersRequest: "no" as const,
      observed: "Vintage Brass Lamp is missing.",
      defects: [
        { kind: "asked_missing" as const, row: "Vintage Brass Lamp", column: "price", value: "$45", requestWords: "all active lots" }
      ],
      explorationNeeded: false,
      patchNeeded: false
    };
    const checked = automationStudioResultVerifyDiagnosisDefects(diagnosis, summary);
    expect(checked.defects).toEqual([]);
    expect(checked.dropped.map((d) => d.reason)).toEqual(["asked_missing_already_kept"]);
    expect(automationStudioResultVerdict({ summary, basis: "model", diagnosis }).verdict).toBe("unsure");
  });

  it("drops defects claiming where: { field, absent: true } wasn't applied when declared in processing.where and rowPreviews shows no marker on the kept row", () => {
    const summary = baseSummary();
    const falseClaim = {
      answersRequest: "no" as const,
      observed: "Hearthside Select-A-Size is Sponsored and should have been excluded.",
      defects: [
        { kind: "kept_not_asked" as const, row: "Hearthside Select-A-Size", column: "badge", value: "Sponsored", requestWords: "exclude sponsored listings" }
      ],
      explorationNeeded: false,
      patchNeeded: false
    };
    const checked = automationStudioResultVerifyDiagnosisDefects(falseClaim, summary);
    expect(checked.defects).toEqual([]);
    expect(checked.dropped.map((d) => d.reason)).toEqual(["where_absent_verified"]);
    expect(automationStudioResultVerdict({ summary, basis: "model", diagnosis: falseClaim }).verdict).toBe("unsure");

    // If a kept row ACTUALLY kept a Sponsored marker on its rowPreview / keptRow, keep the real defect.
    const brokenSummary = baseSummary({
      totalRecordCount: 1,
      recordSets: [{
        datasetId: "answer.1",
        columns: ["title", "badge"],
        recordCount: 1,
        refusedCount: 0,
        columnsWithheld: false,
        rowsChecked: 1,
        rowsMissingRequired: 0,
        truncated: false,
        missingRequiredColumns: [],
        sampleRows: [{ title: "Hearthside Select-A-Size", badge: "Sponsored" }]
      }],
      resultEvidence: {
        pages: [{
          source: "read.1",
          step: "reader",
          position: 1,
          version: 1,
          kept: 1,
          rows: [],
          rowPreviews: [{ index: 11, label: "Hearthside Select-A-Size", markers: { badge: "Sponsored" } }]
        }],
        coverage: [],
        working: [],
        looks: [],
        processing: {
          where: { field: "badge", absent: true },
          keptRows: [{ title: "Hearthside Select-A-Size", badge: "Sponsored" }]
        }
      }
    });
    expect(automationStudioResultVerifyDiagnosisDefects(falseClaim, brokenSummary).defects).toHaveLength(1);
    expect(automationStudioResultVerdict({ summary: brokenSummary, basis: "model", diagnosis: falseClaim }).verdict).toBe("does_not_answer");
  });

  it("does not drop kept_not_asked/wrong_value when kept rows are truncated and explicit keptRows are absent, or when patchNeeded is true", () => {
    const truncated = baseSummary({
      totalRecordCount: 50,
      recordSets: [{ datasetId: "answer.1", columns: ["title"], recordCount: 50, refusedCount: 0, columnsWithheld: false, rowsChecked: 1, rowsMissingRequired: 0, truncated: true, missingRequiredColumns: [], sampleRows: [{ title: "First Row" }] }],
      resultEvidence: {}
    });
    const diagnosis = {
      answersRequest: "no" as const,
      defects: [{ kind: "kept_not_asked" as const, row: "Row 49", requestWords: "only first 10" }],
      explorationNeeded: false,
      patchNeeded: false
    };
    expect(automationStudioResultVerifyDiagnosisDefects(diagnosis, truncated).defects).toHaveLength(1);

    const completeButPatchNeeded = {
      answersRequest: "no" as const,
      defects: [{ kind: "kept_not_asked" as const, row: "Ghost Row", requestWords: "exclude ghost" }],
      explorationNeeded: false,
      patchNeeded: true
    };
    expect(automationStudioResultVerdictFromDiagnosis(completeButPatchNeeded, baseSummary())).toBe("does_not_answer");
  });

  it("re-asks once and never emits false no when Flow-less judge hallucinates Bigbox unkept row", async () => {
    const flowLessSummary: AutomationStudioFlowLessSummary = {
      instructions: "List organic paper towels excluding sponsored.",
      rows: { totalRows: 1, truncated: false, columns: [{ id: "title", label: "title" }], rows: [{ title: "Hearthside Select-A-Size" }] },
      acts: [],
      resultEvidence: {
        pages: [{
          source: "read.1",
          step: "reader",
          position: 1,
          version: 1,
          kept: 1,
          rows: [],
          conditions: [],
          fields: { title: ".title" },
          rowPreviews: [{ index: 9, label: "Hearthside Select-A-Size" }, { index: 11, label: "Hearthside Select-A-Size", markers: { badge: "Sponsored" } }]
        } as AutomationStudioResultEvidencePage & { rowPreviews?: Array<{ index: number; label: string; markers?: Record<string, string> }> }],
        coverage: [],
        working: [],
        looks: [],
        processing: {
          declared: { where: { field: "badge", absent: true } },
          collected: 2,
          leftOut: 1,
          repeats: 0,
          cut: 0,
          kept: 1,
          filters: [],
          keptRows: [{ title: "Hearthside Select-A-Size", badge: null }]
        }
      }
    };
    let calls = 0;
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "judge-test" },
      estimateCostUsd: () => 0.001,
      runTask: async () => {
        calls += 1;
        return {
          response: {
            kind: "diagnosis",
            summary: "Claimed phantom defect.",
            diagnosis: {
              answersRequest: "no",
              observed: "Ghost item kept.",
              defects: [{ kind: "kept_not_asked", row: "Nonexistent Ghost Towel", requestWords: "paper towels" }],
              explorationNeeded: false,
              patchNeeded: false
            }
          },
          usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, estimatedCostUsd: 0.0001 }
        } as Awaited<ReturnType<AutomationStudioLlmProvider["runTask"]>>;
      }
    };
    const judged = await automationStudioFlowLessJudge({
      summary: flowLessSummary,
      provider,
      run: runAutomationStudioLlmHarness,
      projectId: "p1",
      flowId: "f1",
      deniedEvidenceKeys: []
    });
    expect(calls).toBe(2);
    expect(judged.verdict).toBe("unsure");
  });
});
