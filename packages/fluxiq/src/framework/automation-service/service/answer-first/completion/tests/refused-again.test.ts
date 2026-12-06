// What a refusal over the same evidence counts and says, and what it shows of the result: the check
// alone, with no loop around it.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import { AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS, AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE, automationStudioAnswerFirstCompletionCheck, automationStudioAnswerFirstResultHolds } from "../index.ts";

const purse: Parameters<typeof automationStudioAnswerFirstCompletionCheck>[0]["purse"] = { keepBackForJudging: () => undefined };
const columns = [{ id: "title", label: "Title" }];

function made(rows: () => JsonObject[]) {
  let judged = 0;
  const check = automationStudioAnswerFirstCompletionCheck({
    instructions: "List the books on loan",
    rows: async () => ({ datasetId: "dataset.1", totalRows: rows().length, truncated: false, columns, rows: rows() }),
    acts: () => [],
   
    endView: async () => undefined,
    witnesses: () => ({}),
    judge: async () => {
      judged += 1;
      return { verdict: "no", reason: "Not what was asked.", checkedWhat: "the list" };
    },
    purse,
    say: () => undefined
  });
  return { check, judged: () => judged };
}

describe("the same evidence refused again", () => {
  it("counts each one, without a judge, and says what the last no was about and what would change it", async () => {
    const { check, judged } = made(() => [{ title: "Atlas" }, { title: "Birds" }]);
    await check.check({ summary: "Got it." });
    expect(check.state.refusedAgain).toBe(0);
    const again = await check.check({ summary: "Got it, in other words.", notes: { worked: "A note." } });
    expect(check.state.refusedAgain).toBe(1);
    await check.check({ summary: "Got it, in other words again." });
    expect(check.state.refusedAgain).toBe(2);
    expect(judged()).toBe(1);
    if (again.ok) throw new Error("It should have been refused.");
    expect(again.issueCodes).toEqual([AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE]);
    expect(again.feedback.instruction).toContain("Not what was asked.");
    expect(again.feedback.instruction).toContain("Only new evidence changes");
  });

  it("the same rows read in another order are new evidence, and judged again", async () => {
    let shown = [{ title: "Atlas" }, { title: "Birds" }];
    const { check, judged } = made(() => shown);
    await check.check({ summary: "Got it." });
    await check.check({ summary: "Got it." });
    expect(check.state.refusedAgain).toBe(1);
    shown = [{ title: "Birds" }, { title: "Atlas" }];
    await check.check({ summary: "Got it." });
    expect(judged()).toBe(2);
    expect(check.state.refusedAgain).toBe(0);
  });

  it("refuses evidence an earlier no refused, not only the last one, without a judge (run-mwa19obz-abd5d558, 0068-0078)", async () => {
    const { check, judged } = made(() => [{ title: "Atlas" }, { title: "Birds" }]);
    // Without an answer, then with one, then without it again: the third is the first's evidence.
    await check.check({ summary: "Blocked here." });
    await check.check({ summary: "Blocked, with an answer.", answer: "It could not be finished." });
    expect(judged()).toBe(2);
    expect(check.state.refusedAgain).toBe(0);
    const third = await check.check({ summary: "Blocked, said again." });
    expect(judged()).toBe(2);
    expect(check.state.refusedAgain).toBe(1);
    if (third.ok) throw new Error("It should have been refused.");
    expect(third.issueCodes).toEqual([AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE]);
    expect(third.feedback.instruction).toContain("Not what was asked.");
  });

  it("refuses oscillating reworded answerText over identical rows/acts/views without re-judging", async () => {
    const { check, judged } = made(() => [{ title: "Atlas" }, { title: "Birds" }]);
    await check.check({ summary: "Attempt 1.", answer: "Answer variant A." });
    expect(judged()).toBe(1);
    expect(check.state.refusedAgain).toBe(0);
    const second = await check.check({ summary: "Attempt 2.", answer: "Answer variant B with different words." });
    expect(judged()).toBe(1);
    expect(check.state.refusedAgain).toBe(1);
    expect(second).toMatchObject({ ok: false, issueCodes: [AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE] });
  });

  it("escalates repeated pre-judge readiness refusals over unchanged evidence as same_evidence", async () => {
    let calls = 0;
    const check = automationStudioAnswerFirstCompletionCheck({
      instructions: "List the books on loan",
      rows: async () => ({ totalRows: 0, truncated: false, columns: [], rows: [] }),
      acts: () => [],
      processingReadiness: () => ({ state: "missing-evidence", code: "answer_first.processing_schema_missing", reason: "No full retained schema is available." }),
      endView: async () => undefined,
      witnesses: () => ({}),
      judge: async () => {
        calls += 1;
        return { verdict: "no", reason: "no", checkedWhat: "x" };
      },
      purse,
      say: () => undefined
    });
    const first = await check.check({ summary: "First." });
    expect(first).toMatchObject({ ok: false, issueCodes: ["answer_first.processing_schema_missing"] });
    expect(check.state.refusedAgain).toBe(0);
    const second = await check.check({ summary: "Second." });
    expect(second).toMatchObject({ ok: false, issueCodes: [AUTOMATION_STUDIO_ANSWER_FIRST_SAME_EVIDENCE_CODE, "answer_first.processing_schema_missing"] });
    expect(check.state.refusedAgain).toBe(1);
    expect(calls).toBe(0);
  });

  it("says what a check that reads no draft reads, and leaves a not-judged free to ask again", () => {
    expect(AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS.sentAgain).toContain("never the draft");
    expect(AUTOMATION_STUDIO_ANSWER_FIRST_REFUSED_WORDS.sentAgainUnjudged).toContain("not a no");
  });
});

describe("what the result holds, as the model is shown it", () => {
  const holds = (rows: JsonObject[], denied: string[] = [], over: object = {}) => automationStudioAnswerFirstResultHolds({ rows: { totalRows: rows.length, truncated: false, columns: [{ id: "title", label: "Title" }, { id: "token", label: "Token" }], rows, ...over }, acts: 2 }, denied);

  it("keeps the rows' order and counts, by what the check reads", () => {
    expect(holds([{ title: "Birds", handle: "h1" }, { title: "Atlas", handle: "h2" }])).toEqual({ totalRows: 2, columns: ["title", "token"], rowsInOrder: [{ title: "Birds" }, { title: "Atlas" }], acts: 2 });
  });

  it("holds no column or value that may not be sent", () => {
    const shown = holds([{ title: "Atlas", token: "kept out" }, { title: "sk-abcdefghij0123456789abcd", token: "kept out" }], ["token"]);
    expect(shown.columns).toEqual(["title"]);
    expect(JSON.stringify(shown)).not.toContain("kept out");
    expect(JSON.stringify(shown)).not.toContain("sk-abcdefghij");
    expect(JSON.stringify(shown)).toContain("[withheld]");
  });

  it("shows a long result's rows and cell values whole, in order", () => {
    const long = Array.from({ length: 100 }, (_, index) => ({ title: `${index} ${"x".repeat(500)}` }));
    const shown = holds(long);
    expect(shown.rowsInOrder).toEqual(long);
    expect(shown.moreRowsNotShownHere).toBeUndefined();
  });

  it("says plainly when it holds nothing", () => {
    expect(holds([])).toEqual({ totalRows: 0, acts: 2 });
  });
});

describe("the answer a result is shown with", () => {
  it("is the latest completion's own, never a refused one's carried past a completion that gave none (run-mwa19obz-abd5d558)", async () => {
    let rows = [{ title: "Atlas" }];
    const { check } = made(() => rows);
    await check.check({ summary: "Blocked.", answer: "It could not be finished because of a check." });
    expect(check.state.answerText).toBe("It could not be finished because of a check.");
    rows = [{ title: "Atlas" }, { title: "Birds" }];
    await check.check({ summary: "Listed." });
    expect(check.state.answerText).toBeUndefined();
  });
});
