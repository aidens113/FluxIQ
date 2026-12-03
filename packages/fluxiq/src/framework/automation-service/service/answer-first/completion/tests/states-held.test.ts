// A state a whole replay found already shown is evidence for whatever checks the result, and never the result by itself
// (t1130, `../states-held.ts`, `../check.ts`). The check alone, with no loop around it, so each caller's calls can be counted.
import type { AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstCompletionCheck, type AutomationStudioAnswerFirstReplayRecord } from "../index.ts";
import { automationStudioAnswerFirstStatesHeld } from "../states-held.ts";

type Given = Parameters<typeof automationStudioAnswerFirstCompletionCheck>[0];
type Step = AutomationStudioAnswerFirstReplayRecord["steps"][number];

const NO_ROWS = { columns: [], empty: true };
const HELD: Step = { position: 2, ran: "skipped", skipped: "already_in_state" };

/** A replay that opened the page and found its one act's state already shown, of a Flow proven whole or not. */
function replay(change: Partial<AutomationStudioAnswerFirstReplayRecord> = {}, saved: Partial<AutomationStudioAnswerFirstReplayRecord["saved"]> = {}): AutomationStudioAnswerFirstReplayRecord {
  return { saved: { label: "confirmed", provenWhole: false, shape: NO_ROWS, ...saved }, reachedEnd: true, steps: [{ position: 1, ran: "passed" }, HELD], repaired: false, ...change };
}

function made(record: AutomationStudioAnswerFirstReplayRecord | undefined, over: Pick<Partial<Given>, "confirm" | "rows" | "acts"> = {}) {
  const calls = { judged: 0, checked: 0 };
  const confirm = over.confirm?.check ? { ...over.confirm, check: (async (...asked) => {
    calls.checked += 1;
    return await over.confirm!.check!(...asked);
  }) as NonNullable<typeof over.confirm.check> } : over.confirm;
  const check = automationStudioAnswerFirstCompletionCheck({
    instructions: "Keep my loans on the hold shelf",
    rows: over.rows ?? (async () => ({ totalRows: 0, truncated: false, columns: [], rows: [] })),
    acts: over.acts ?? (() => []),
    readsRan: () => false,
    endView: async () => undefined,
    witnesses: () => ({}),
    judge: async () => {
      calls.judged += 1;
      return { verdict: "yes", reason: "They are on the shelf.", checkedWhat: "the shelf" };
    },
    ...(confirm ? { confirm } : {}),
    purse: { keepBackForJudging: () => undefined },
    say: () => undefined,
    replay: () => record
  });
  return { calls, state: check.state, complete: () => check.check({ summary: "The saved Flow ran from its start to its end." }) };
}

const refusedAs = async (lane: ReturnType<typeof made>): Promise<readonly string[]> => {
  const answered = await lane.complete();
  return answered.ok ? [] : answered.issueCodes;
};

describe("the states a replay found already shown", () => {
  it("counts the steps passed over because the asked state was shown, and no other step", () => {
    expect(automationStudioAnswerFirstStatesHeld(replay())).toBe(1);
    expect(automationStudioAnswerFirstStatesHeld(replay({ steps: [HELD, { position: 2, ran: "passed" }, { ...HELD, position: 3 }] }))).toBe(2);
    for (const skipped of ["already_done", "absent", "absent_not_done", "not_arisen", "routed_elsewhere", undefined] as const) {
      expect(automationStudioAnswerFirstStatesHeld(replay({ steps: [{ position: 1, ran: "skipped", skipped }] })), String(skipped)).toBe(0);
    }
    for (const ran of ["passed", "failed", "not_reached"] as const) expect(automationStudioAnswerFirstStatesHeld(replay({ steps: [{ ...HELD, ran }] })), ran).toBe(0);
  });

  it("counts nothing of a replay that stopped short, or of a completion that is no replay", () => {
    expect(automationStudioAnswerFirstStatesHeld(replay({ reachedEnd: false }))).toBe(0);
    expect(automationStudioAnswerFirstStatesHeld(undefined)).toBe(0);
  });
});

describe("a completion whose only evidence is a state already shown", () => {
  it("is the caller's check's to decide, with no model call", async () => {
    const yes = made(replay(), { confirm: { judge: "off", check: () => true } });
    expect(await yes.complete()).toEqual({ ok: true });
    expect(yes.calls).toEqual({ judged: 0, checked: 1 });
    expect(yes.state).toMatchObject({ achieved: true, confirmedBy: "check", statesAlone: true });

    const no = made(replay(), { confirm: { judge: "off", check: () => "The loans are not on the shelf." } });
    expect(await refusedAs(no)).toEqual(["answer_first.check_no"]);
    expect(no.state.achieved).toBe(false);
  });

  it("is never taken where nothing checks: no check of the caller's, and the judge off", async () => {
    for (const record of [replay(), replay({}, { provenWhole: true })]) {
      const lane = made(record, { confirm: { judge: "off" } });
      expect(await refusedAs(lane)).toEqual(["answer_first.nothing_to_judge"]);
      expect(lane.state).toMatchObject({ achieved: false });
      expect(lane.state.takenUnverified).toBeUndefined();
      expect(lane.calls.judged).toBe(0);
    }
  });

  it("is the judge's where no check is given, until a whole run of the Flow was judged: then it stands on its record", async () => {
    const unproven = made(replay());
    expect(await unproven.complete()).toEqual({ ok: true });
    expect(unproven.calls.judged).toBe(1);
    expect(unproven.state).toMatchObject({ achieved: true, deviation: "flow_not_proven", statesAlone: true });

    const proven = made(replay({}, { provenWhole: true }), { confirm: { judge: "auto" } });
    expect(await proven.complete()).toEqual({ ok: true });
    expect(proven.calls.judged).toBe(0);
    expect(proven.state).toMatchObject({ achieved: true, onRecord: true, statesAlone: true });

    const always = made(replay({}, { provenWhole: true }), { confirm: { judge: "always" } });
    await always.complete();
    expect(always.calls.judged).toBe(1);
  });

  it("is nothing to judge where the replay stopped short, or passed its act over for another reason", async () => {
    const short = made(replay({ reachedEnd: false }), { confirm: { judge: "auto", check: () => true } });
    const absent = made(replay({ steps: [{ position: 1, ran: "skipped", skipped: "absent_not_done" }] }), { confirm: { judge: "auto", check: () => true } });
    for (const lane of [short, absent]) {
      expect(await refusedAs(lane)).toEqual(["answer_first.nothing_to_judge"]);
      expect(lane.calls).toEqual({ judged: 0, checked: 0 });
    }
  });
});

describe("a completion that holds more than a state already shown", () => {
  const rows = async () => ({ datasetId: "dataset.1", totalRows: 1, truncated: false, columns: [{ id: "title", label: "Title" }], rows: [{ title: "Atlas" }] });
  const act = { actId: "act.1", state: "landed" } as unknown as AutomationStudioAttemptAct;

  it("is the rows' or the act's, checked as it was, and does not rest on the state alone", async () => {
    for (const more of [{ rows }, { acts: () => [act] }]) {
      const checked = made(replay(), { ...more, confirm: { judge: "auto", check: () => true } });
      expect(await checked.complete()).toEqual({ ok: true });
      expect(checked.state.achieved).toBe(true);
      expect(checked.state.statesAlone).toBeUndefined();
      // Unchecked, rows or a landed act are taken as they are, as they always were.
      const taken = made(replay(), { ...more, confirm: { judge: "off" } });
      expect(await taken.complete()).toEqual({ ok: true });
      expect(taken.state).toMatchObject({ achieved: false, takenUnverified: true });
    }
  });

  it("judges a proven replay whose act was already so and whose read came back empty", async () => {
    const lane = made(replay({}, { provenWhole: true, shape: { columns: ["title"], empty: false } }));
    await lane.complete();
    expect(lane.calls.judged).toBe(1);
    expect(lane.state.deviation).toBe("shape_differs");
  });
});
