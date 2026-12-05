// Whether a task asks for rows is the model's declaration (`core.set_result_processing`), never the words of the
// person's sentence (t1144, WE-5): a request that says "records", "rows" or "columns" of the things it acts on
// is checked like any other when no data task was declared, and is not refused for a read that never ran.
import type { AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstCompletionCheck } from "../index.ts";

const purse: Parameters<typeof automationStudioAnswerFirstCompletionCheck>[0]["purse"] = { keepBackForJudging: () => undefined };
const ACT = { state: "landed" } as unknown as AutomationStudioAttemptAct;
const WORDS_OF_ROWS = "Pause every record on two rows, then list the records in a table with columns town and amount.";

function made(readiness?: { state: "legacy" | "not-applicable" | "ready" }) {
  let judged = 0;
  const check = automationStudioAnswerFirstCompletionCheck({
    instructions: WORDS_OF_ROWS,
    rows: async () => ({ totalRows: 0, truncated: false, columns: [], rows: [] }),
    acts: () => [ACT],
    ...(readiness ? { processingReadiness: () => readiness } : {}),
    endView: async () => undefined,
    witnesses: () => ({}),
    judge: async () => {
      judged += 1;
      return { verdict: "yes", reason: "It is what was asked.", checkedWhat: "the result" };
    },
    purse,
    say: () => undefined
  });
  return { check, judged: () => judged };
}

describe("a request that uses the words of rows", () => {
  it("is judged when no data task was declared, as an action-only task is", async () => {
    const { check, judged } = made();
    expect(await check.check({ summary: "Paused them." })).toEqual({ ok: true });
    expect(judged()).toBe(1);
  });

  it("is judged when the task declared itself action-only", async () => {
    const { check, judged } = made({ state: "not-applicable" });
    expect(await check.check({ summary: "Paused them." })).toEqual({ ok: true });
    expect(judged()).toBe(1);
  });
});
