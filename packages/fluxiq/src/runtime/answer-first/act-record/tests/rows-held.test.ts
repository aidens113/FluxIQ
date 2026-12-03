// The act record holds every row any read returned, every read each row was in, and every row's
// words for the line a person reads, for as long as the record itself (t1131): a row dropped by a
// count was a row whose act could happen twice.
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioAttemptActEntry } from "../contracts.ts";
import { automationStudioAttemptActRowIdentity } from "../identity/index.ts";
import { AutomationStudioAttemptActItems } from "../item-names.ts";
import { AutomationStudioAttemptActRowTies } from "../row-ties.ts";

const row = (index: number): JsonObject => ({ title: `Listing number ${index}`, code: `code-${index}` });

describe("the rows an act record holds", () => {
  it("keeps every row any read returned, past the 5,000 it once held", () => {
    const ties = new AutomationStudioAttemptActRowTies();
    ties.note(Array.from({ length: 3_000 }, (_, index) => row(index)));
    ties.note(Array.from({ length: 3_000 }, (_, index) => row(3_000 + index)));
    const held = ties.data();
    expect(held).toHaveLength(6_000);
    expect(held.some((noted) => noted.row === automationStudioAttemptActRowIdentity(row(0)))).toBe(true);
  });

  it("keeps every read a row was in, past the eight it once remembered", () => {
    const ties = new AutomationStudioAttemptActRowTies();
    for (let read = 0; read < 10; read += 1) ties.note([row(1), row(2)]);
    expect(ties.data().map((noted) => noted.reads)).toEqual([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]);
  });

  it("keeps every row's words for the line a person reads, past the 5,000 it once held", () => {
    const items = new AutomationStudioAttemptActItems();
    for (let index = 0; index < 5_001; index += 1) items.noteRow(row(index));
    const entry = { rows: [automationStudioAttemptActRowIdentity(row(0))!] } as unknown as AutomationStudioAttemptActEntry;
    expect(items.of(entry)).toMatch(/Listing number 0/u);
  });
});
