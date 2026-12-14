// Action-only Flows whose saved steps ran whole without lasting acts or data rows still
// complete cleanly on replay (both with `judge: "off"` and on-record `judge: "auto"`),
// while unchecked `already_in_state` skips remain refused (`./states-held.test.ts`).
import { describe, expect, it } from "vitest";
import {
  automationStudioAnswerFirstCompletionCheck,
  type AutomationStudioAnswerFirstReplayRecord
} from "../index.ts";

const NO_ROWS = { columns: [], empty: true };

function nonLastingReplay(
  change: Partial<AutomationStudioAnswerFirstReplayRecord> = {},
  saved: Partial<AutomationStudioAnswerFirstReplayRecord["saved"]> = {}
): AutomationStudioAnswerFirstReplayRecord {
  return {
    saved: { label: "confirmed", provenWhole: true, shape: NO_ROWS, ...saved },
    reachedEnd: true,
    steps: [
      { position: 1, ran: "passed" },
      { position: 2, ran: "passed" }
    ],
    repaired: false,
    ...change
  };
}

function makeCheck(
  record: AutomationStudioAnswerFirstReplayRecord | undefined,
  confirm?: Parameters<typeof automationStudioAnswerFirstCompletionCheck>[0]["confirm"]
) {
  let judged = 0;
  const check = automationStudioAnswerFirstCompletionCheck({
    instructions: "Click the rock and walk back to bank",
    rows: async () => ({ totalRows: 0, truncated: false, columns: [], rows: [] }),
    acts: () => [],
    endView: async () => undefined,
    witnesses: () => ({}),
    judge: async () => {
      judged += 1;
      return { verdict: "yes", reason: "Done.", checkedWhat: "the screen" };
    },
    ...(confirm ? { confirm } : {}),
    purse: { keepBackForJudging: () => undefined },
    say: () => undefined,
    replay: () => record
  });
  return { check, judged: () => judged };
}

describe("replay completion for action-only non-lasting Flows", () => {
  it("accepts whole non-lasting replay as takenUnverified when judge is off and no check is given", async () => {
    const { check, judged } = makeCheck(nonLastingReplay({}, { label: "unverified", provenWhole: false }), {
      judge: "off"
    });
    expect(await check.check({ summary: "The saved Flow ran from its start to its end." })).toEqual({ ok: true });
    expect(judged()).toBe(0);
    expect(check.state.takenUnverified).toBe(true);
    expect(check.state.achieved).toBe(false);
  });

  it("accepts proven whole non-lasting replay on its own record at 0 judge calls when judge is auto", async () => {
    const { check, judged } = makeCheck(nonLastingReplay(), { judge: "auto" });
    expect(await check.check({ summary: "The saved Flow ran from its start to its end." })).toEqual({ ok: true });
    expect(judged()).toBe(0);
    expect(check.state).toMatchObject({ achieved: true, onRecord: true, timesChecked: 1 });
  });

  it("refuses with nothing_to_judge if the non-lasting replay stopped short or failed a step", async () => {
    for (const record of [
      nonLastingReplay({ reachedEnd: false }),
      nonLastingReplay({ steps: [{ position: 1, ran: "failed" }] }),
      nonLastingReplay({ steps: [{ position: 1, ran: "skipped", skipped: "absent_not_done" }] })
    ]) {
      const { check, judged } = makeCheck(record, { judge: "off" });
      const res = await check.check({ summary: "The saved Flow ran from its start to its end." });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.issueCodes).toEqual(["answer_first.nothing_to_judge"]);
      expect(judged()).toBe(0);
    }
  });
});
