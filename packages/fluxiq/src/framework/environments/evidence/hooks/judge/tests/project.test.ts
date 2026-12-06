// What a judge is told of an environment's answers, as findings with no gap.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import { automationStudioProjectJudgeEvidence } from "../../../../../../runtime/result-verification/judge-evidence/index.ts";
import { environmentNames } from "../../../../names/index.ts";
import { kioskEnvironment } from "../../../../tests/made-up-environment.ts";
import { environmentDataFacts, environmentJudgeEvidence } from "../index.ts";

const project = environmentJudgeEvidence(kioskEnvironment, environmentNames(kioskEnvironment));
const finding = (input: Parameters<typeof project>[0]) => automationStudioProjectJudgeEvidence(input, project, ["ref"]);
const VIEW = '[nabcd] button "Pay" · tap, pay';

describe("a judge's evidence of an environment", () => {
  it("states the view before and after whole, and names a state with none as a gap", () => {
    expect(finding({ source: "state", phase: "before", evidence: { evidence: { view: VIEW } } })).toEqual({ role: "observation", evidence: { view: VIEW }, missing: [], withheld: false });
    expect(finding({ source: "state", phase: "after", evidence: { evidence: { other: 1 } } })).toMatchObject({ missing: ["environment_judge.view_missing"], withheld: true });
  });

  it("tells an act by what it answered, its view left out and said to be", () => {
    expect(finding({ source: "call", definitionId: "kiosk.tap", evidence: { evidence: { view: VIEW, settled: true, ok: false, code: "environment.node.gone", message: "Gone." }, source: { callId: "c1" } } }))
      .toEqual({ role: "action", evidence: { source: { callId: "c1" }, ok: false, code: "environment.node.gone", message: "Gone.", viewOmitted: true }, missing: [], withheld: false });
    expect(finding({ source: "call", definitionId: "kiosk.pay", evidence: { evidence: { view: VIEW, settled: true, changed: ["a line"] } } })).toMatchObject({ role: "action", evidence: { changed: ["a line"], viewOmitted: true }, missing: [] });
  });

  it("tells a read by its counts and columns, never its rows, and a value that is not rows as it is", () => {
    const preview: JsonObject = { run: "data-1", captured: 40, shown: 2, coverage: { complete: true }, columns: ["title"], asked: ["title"], leftOutByConditions: { total: 3, run: "data-2" }, rows: [["Harbour tour"], ["Night ferry"]], estimate: { estimatedTokens: 9 }, note: "…" };
    const told = finding({ source: "call", definitionId: "kiosk.read", evidence: { evidence: { view: VIEW, settled: true, data: preview, listKey: "tickets", readRows: { rows: [{ title: "Harbour tour" }] } }, source: { callId: "c2" } } });
    expect(told).toEqual({ role: "data", evidence: { source: { callId: "c2" }, data: { captured: 40, coverage: { complete: true }, columns: ["title"], asked: ["title"], leftOutByConditions: 3 }, listKey: "tickets", viewOmitted: true }, missing: [], withheld: false });
    expect(environmentDataFacts([{ title: "Night ferry" }])).toEqual({ captured: 1 });
    expect(environmentDataFacts({ captured: 1, columns: [{ name: "value", type: "string" }], rows: [["best_match"]] })).toEqual({
      captured: 1,
      columns: [{ name: "value", type: "string" }],
      rows: [["best_match"]]
    });
    expect(environmentDataFacts("12.50")).toBe("12.50");
    expect(environmentDataFacts(["a", "b"])).toEqual(["a", "b"]);
  });

  it("tells a saved Flow's step by its plain answers, and takes no row and no record with it", () => {
    const record = { attributes: { role: "row", handle: "hidden-handle" } };
    const told = finding({ source: "flow-attempt", definitionId: "kiosk.read", evidence: { evidence: { success: true, rows: [{ node: { rowNode: record } }], result: { data: [{ node: { rowNode: record } }], error: "kiosk.read.failed" } }, source: { nodeId: "n1", attemptId: "a1" } } });
    expect(told).toEqual({ role: "data", evidence: { source: { nodeId: "n1", attemptId: "a1" }, success: true, rows: { captured: 1 }, data: { captured: 1 }, error: "kiosk.read.failed" }, missing: [], withheld: false });
    expect(finding({ source: "flow-attempt", definitionId: "kiosk.tap", evidence: { evidence: {}, source: { nodeId: "n1" } } })).toMatchObject({ role: "action", missing: [] });
  });

  it("is never a gap for a call that answered nothing, one of no action, or an older record", () => {
    expect(finding({ source: "call", definitionId: "kiosk.tap", evidence: { evidence: null } })).toMatchObject({ role: "action", missing: [] });
    expect(finding({ source: "call", definitionId: "someone.elses", evidence: { evidence: "words" } })).toMatchObject({ role: "observation", evidence: { answered: "words" }, missing: [] });
    expect(finding({ source: "legacy", evidence: { evidence: { readPage: { where: "screen/tickets" } } } })).toMatchObject({ role: "observation", evidence: { readPage: { where: "screen/tickets" } }, missing: [] });
  });
});
