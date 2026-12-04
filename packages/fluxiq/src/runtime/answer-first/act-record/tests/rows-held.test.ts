// The act record holds every row any read returned, every read each row was in, and every row's
// words for the line a person reads, for as long as the record itself (t1131): a row dropped by a
// count was a row whose act could happen twice.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioAttemptActEntry } from "../contracts.ts";
import { automationStudioAttemptActRowIdentity } from "../identity/index.ts";
import { AutomationStudioAttemptActItems } from "../item-names.ts";
import { AutomationStudioAttemptActRecord } from "../record.ts";
import { AutomationStudioAttemptActRowTies } from "../row-ties.ts";

const row = (index: number): JsonObject => ({ title: `Listing number ${index}`, code: `code-${index}` });

describe("the rows an act record holds", () => {
  it("keeps every row any read returned, past the 5,000 it once held", () => {
    const ties = new AutomationStudioAttemptActRowTies();
    ties.note(Array.from({ length: 3_000 }, (_, index) => row(index)));
    ties.note(Array.from({ length: 3_000 }, (_, index) => row(3_000 + index)));
    const held = ties.data().rows;
    expect(held).toHaveLength(6_000);
    expect(held.some((noted) => noted.row === automationStudioAttemptActRowIdentity(row(0)))).toBe(true);
  });

  it("keeps every read a row was in, past the eight it once remembered", () => {
    const ties = new AutomationStudioAttemptActRowTies();
    for (let read = 0; read < 10; read += 1) ties.note([row(1), row(2)]);
    expect(ties.data().reads).toEqual([{ rows: [0, 1], reads: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }]);
  });

  it("keeps every row's words for the line a person reads, past the 5,000 it once held", () => {
    const items = new AutomationStudioAttemptActItems();
    for (let index = 0; index < 5_001; index += 1) items.noteRow(row(index));
    const entry = { rows: [automationStudioAttemptActRowIdentity(row(0))!] } as unknown as AutomationStudioAttemptActEntry;
    expect(items.of(entry)).toMatch(/Listing number 0/u);
  });

  it("t1131 finding 15: a list read again and again costs each read and each answer the same, and what is kept only which reads they were", () => {
    const list = Array.from({ length: 200 }, (_, index) => ({ title: `Listing number ${index} with a few words`, seller: `Person ${index}`, price: `${index}.00`, link: `/items/${index}` }));
    const ties = new AutomationStudioAttemptActRowTies();
    const readMs = (times: number): number => {
      const started = performance.now();
      for (let read = 0; read < times; read += 1) ties.note(list);
      return (performance.now() - started) / times;
    };
    const answerMs = (): number => {
      const started = performance.now();
      for (let index = 0; index < 20; index += 1) {
        ties.noteActed({ title: `Pressed listing ${index}`, price: `${index}.00` });
        ties.sameAs(list[index]!);
      }
      return performance.now() - started;
    };
    readMs(20);
    const kept = JSON.stringify(ties.data()).length;
    const early = readMs(80);
    const answered = answerMs();
    readMs(800);
    const late = readMs(100);
    expect(late, `a read took ${early.toFixed(2)} ms early and ${late.toFixed(2)} ms after a thousand`).toBeLessThan(early * 3 + 10);
    expect(answerMs()).toBeLessThan(answered * 4 + 200);
    expect(ties.data().reads).toHaveLength(1);
    expect(ties.data().reads![0]!.reads).toHaveLength(1_000);
    expect(JSON.stringify(ties.data()).length).toBeLessThan(kept + 200 * 120);
  }, 120_000);

  it("t1131 finding 15: while a write of the record is under way, one more waits, whatever changes meanwhile, and it holds them all", async () => {
    let release: () => void = () => undefined;
    const written: number[] = [];
    let first = true;
    const record = new AutomationStudioAttemptActRecord({
      persist: async (data) => {
        written.push(data.rows.length);
        if (!first) return;
        first = false;
        await new Promise<void>((resolve) => { release = resolve; });
      }
    });
    record.noteReadRows([row(0)]);
    await record.flushed();
    expect(written, "a record of no act carries nothing").toEqual([]);
    const call = { actionId: "core.press", parameters: { target: { text: "Accept" } }, consequences: ["modify_existing"], stage: "exploration" as const };
    const begun = record.begun(call, { what: "Accept", where: "the list" });
    await new Promise((resolve) => setImmediate(resolve));
    for (let index = 1; index <= 500; index += 1) record.noteReadRows([row(index)]);
    expect(written).toEqual([1]);
    release();
    await begun;
    await record.flushed();
    expect(written).toEqual([1, 501]);
    expect(record.data().reads).toHaveLength(501);
  });
});
