// An environment's view is one text, which a judge is shown as a page: found in a
// state, an end view and a trail entry, told apart from a row that has a column of
// that name, and never shown twice, whether or not its lines carry node ids. The
// environment is a kind no realistic scenario uses (a lift panel).
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioRunResultSummary } from "../../contracts/index.ts";
import { automationStudioResultJudgeSummary, AutomationStudioJudgePageViews } from "../index.ts";
import { automationStudioJudgePageOf } from "../page-of.ts";

const READ = '[nabcd] button "Floor 4" lit · press\n  [nefgh] sign "Closed"';
const LOOKED = 'button "Floor 4" lit · press\n  sign "Closed"';
const textsOf = (value: JsonObject | undefined): string[] | undefined => automationStudioJudgePageOf(value)?.lines.map((line) => line.text);

describe("an environment's view as a page", () => {
  it("is found in a state, beside its settled flag, and inside an end view", () => {
    expect(textsOf({ view: READ })).toEqual(READ.split("\n"));
    expect(textsOf({ view: READ, settled: true, code: "lift.press.done" })).toEqual(READ.split("\n"));
    expect(textsOf({ after: 3, view: { view: LOOKED } })).toEqual(LOOKED.split("\n"));
  });

  it("is not a row's column, an empty text, nor anything beside a keyed page", () => {
    expect(automationStudioJudgePageOf({ read: { view: "Garden view", price: 80 } })).toBeUndefined();
    expect(automationStudioJudgePageOf({ view: "", settled: true })).toBeUndefined();
    expect(textsOf({ view: "words", settled: true, pageView: { key: "k", lines: [{ key: "1", text: "keyed" }] } })).toEqual(["keyed"]);
  });

  it("is shown for the end, the state before and the entries that hold another, each once", () => {
    const views = AutomationStudioJudgePageViews.read({
      endView: { view: { view: LOOKED } },
      witnesses: { before: { view: "button \"Floor 1\" · press" }, after: { view: LOOKED } },
      trail: [{ n: 1, did: "lift.press", found: { view: "[nzzzz] sign \"Moving\"", settled: false } }, { n: 2, did: "lift.press", found: { view: READ, settled: true } }]
    }, true, [])!;
    expect(Object.keys(views).filter((name) => name !== "note")).toEqual(["endView", "witnesses.before", "trail.1"]);
    expect(views["trail.1"]).toEqual({ text: '[nzzzz] sign "Moving"' });
  });

  it("is not shown again where the judge's summary already states it whole", () => {
    const base: AutomationStudioRunResultSummary = { schemaVersion: "automation-studio.run-result-summary.v1", withheld: false, recordSets: [], flowShape: [], totalRecordCount: 0, totalRefusedCount: 0, totalRowsMissingRequired: 0, recordSetCount: 0, endView: { view: { view: LOOKED } } };
    const summary = { ...base, acts: [{ what: "Floor 4", where: "", classes: ["modify_existing"], state: "landed" }], witnesses: { before: { view: "button \"Floor 1\" · press" }, after: { view: LOOKED } }, trail: { note: "", entries: [{ n: 1, did: "lift.press", found: { view: READ, settled: true } }, { n: 2, did: "lift.press", found: { view: "[nzzzz] sign \"Moving\"", settled: false } }] } };
    const shown = automationStudioResultJudgeSummary(summary, { judgeEvidenceVersion: 1, deniedEvidenceKeys: [], projectJudgeEvidence: (input) => (input.source === "state" ? { role: "observation", evidence: (input.evidence as JsonObject).evidence! } : { role: "action", evidence: { viewOmitted: true } }) });
    const views = AutomationStudioJudgePageViews.of(shown)!;
    expect(Object.keys(views).filter((name) => name !== "note")).toEqual(["trail.2"]);
  });
});
