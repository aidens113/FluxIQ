// A lasting act whose effect is not known (its answer never came, or nothing showed what it did) is never made again in its task: refused at every press,
// whatever was looked at before or after the refusal, after a restart, and in a later attempt it is
// carried into. A press begun and never answered is held so too. Its answer arriving settles it as
// any answer does. A shop's refund desk.

import { describe, expect, it } from "vitest";
import { AutomationStudioAttemptActRecord, automationStudioAttemptActSeed, parseAutomationStudioAttemptActRecordData, type AutomationStudioAttemptActCall, type AutomationStudioAttemptActRecordData } from "../index.ts";

const WORDS = { what: "Refunded", where: "On the order" };
const refund = (over: Partial<AutomationStudioAttemptActCall> = {}): AutomationStudioAttemptActCall => ({ actionId: "refund", parameters: { target: "order-1041", amount: 9.75 }, consequences: ["move_money"], stage: "exploration", ...over });
const readBack = (data: AutomationStudioAttemptActRecordData) => {
  const read = parseAutomationStudioAttemptActRecordData(JSON.parse(JSON.stringify(data)));
  if (!read.ok) throw new Error(read.issues.join(", "));
  return new AutomationStudioAttemptActRecord({ seed: read.data });
};
/** Refused as unanswered: held, and no look opens it. */
const heldUnanswered = (record: AutomationStudioAttemptActRecord) => expect(record.admit(refund())).toMatchObject({ kind: "look_first", unknown: true });

describe("a lasting act whose effect is not known", () => {
  it("is refused at every press, a look after each refusal included", () => {
    const record = new AutomationStudioAttemptActRecord();
    record.settled(refund(), { effectApplied: false, uncertain: true, words: WORDS });
    for (let press = 0; press < 3; press += 1) {
      heldUnanswered(record);
      record.looked();
    }
    heldUnanswered(record);
  });

  it("stays refused after a restart of the attempt and in a later attempt it is carried into", () => {
    const record = new AutomationStudioAttemptActRecord();
    record.settled(refund(), { effectApplied: false, uncertain: true, words: WORDS });
    heldUnanswered(record);
    record.looked();
    for (const fresh of [readBack(record.data()), new AutomationStudioAttemptActRecord({ seed: automationStudioAttemptActSeed({ data: record.data() })! })]) {
      fresh.looked();
      heldUnanswered(fresh);
      fresh.looked();
      heldUnanswered(fresh);
    }
  });

  it("is held so when it was begun and never answered: the process died mid-press", async () => {
    const written: AutomationStudioAttemptActRecordData[] = [];
    const dying = new AutomationStudioAttemptActRecord({ persist: async (data) => { written.push(data); } });
    expect(await dying.begun(refund(), WORDS)).toBe("on_record");
    const data = written.at(-1)!;
    for (const fresh of [readBack(data), new AutomationStudioAttemptActRecord({ seed: automationStudioAttemptActSeed({ data })! })]) {
      fresh.looked();
      heldUnanswered(fresh);
      fresh.looked();
      heldUnanswered(fresh);
    }
  });

  it("is settled by its own answer once it comes: landed, it is done; did nothing, nothing holds it", async () => {
    const landed = new AutomationStudioAttemptActRecord();
    const sent = refund();
    await landed.begun(sent, WORDS);
    landed.settled(sent, { effectApplied: true, words: WORDS });
    expect(landed.admit(refund()).kind).toBe("already_done");
    expect(landed.data().acts[0]).not.toHaveProperty("unknown");

    const nothing = new AutomationStudioAttemptActRecord();
    const unsent = refund();
    await nothing.begun(unsent, WORDS);
    nothing.settled(unsent, { effectApplied: false, words: WORDS });
    expect(nothing.admit(refund()).kind).toBe("run");
  });

  it("holds only its own act: another order's refund runs", () => {
    const record = new AutomationStudioAttemptActRecord();
    record.settled(refund(), { effectApplied: false, uncertain: true, words: WORDS });
    expect(record.admit(refund({ parameters: { target: "order-2207", amount: 9.75 } })).kind).toBe("run");
  });
});
