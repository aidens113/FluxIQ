import { describe, expect, it } from "vitest";
import type { JsonObject, JsonPrimitive } from "../../../../core/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { MODEL_VIEW_ALLOWANCE_TOKENS, MODEL_VIEW_PREVIEW_ROWS } from "../../../../runtime/model-presentation/index.ts";
import { environmentDataAnswer, environmentRowsRange, environmentRowTables, EnvironmentRunData, estimateEnvironmentDataTokens } from "../index.ts";
import { SCOPE, TICKET_NAME, ticketData, ticketResult, ticketRow } from "./ticket-data.ts";

const NEVER_SHOWN = [/staff/iu, /SECRET-/u, /gate-mark/u, /"code"/u, /not_shown/u, /screen\/list/u, /PIN-7F3Q/u, /r-0/u, /tickets-by-the-door/u];

function answer(result = ticketResult(10_000), allowance?: number) {
  const runData = new EnvironmentRunData();
  const data = ticketData(result);
  const said = environmentDataAnswer({ environment: kioskEnvironment, data, runData, scope: SCOPE, ...(allowance === undefined ? {} : { allowance }) });
  return { data, runData, said, preview: said.evidence.data as JsonObject & { rows: JsonPrimitive[][]; shown: number; captured: number; run: string } };
}

describe("what the model is shown of ten thousand rows", () => {
  it("is within the allowance, whole row by whole row, with what was captured and shown counted", () => {
    const { data, preview, said } = answer();
    expect(data.rows).toHaveLength(10_000);
    expect(preview.captured).toBe(10_000);
    expect(preview.shown).toBe(preview.rows.length);
    expect(preview.shown).toBe(MODEL_VIEW_PREVIEW_ROWS);
    expect(preview.shown).toBeLessThan(10_000);
    expect(estimateEnvironmentDataTokens(said.evidence.data)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    expect(preview.estimate).toMatchObject({ allowanceEstimatedTokens: MODEL_VIEW_ALLOWANCE_TOKENS, method: expect.stringContaining("estimate") });
    expect((preview.estimate as JsonObject).estimatedTokens).toBeGreaterThanOrEqual(estimateEnvironmentDataTokens(said.evidence.data));
    expect((preview.estimate as JsonObject).estimatedTokens).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    expect(String(preview.note)).toContain(`the first ${preview.shown} of the 10000 captured`);
    expect(preview.coverage).toEqual({ complete: true, listGoesOn: true });
  });

  it("signals all parts captured when coverage.complete is true without more, while keeping 100% of captured rows reachable", () => {
    const { data, runData, preview } = answer(ticketResult(300, { coverage: { complete: true }, list: { key: "tickets-all" } }));
    expect(data.rows).toHaveLength(300);
    expect(preview.captured).toBe(300);
    expect(preview.shown).toBe(MODEL_VIEW_PREVIEW_ROWS);
    expect(preview.rows).toHaveLength(MODEL_VIEW_PREVIEW_ROWS);
    expect(preview.coverage).toEqual({ complete: true, allPartsCaptured: true });
    expect(String(preview.note)).toContain("All 300 rows across all parts were captured (coverage.complete: true); no paging call is needed.");
    expect(estimateEnvironmentDataTokens(preview)).toBeLessThan(1_500);
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 299, endIndexExclusive: 300 })).toMatchObject({ ok: true, evidence: { captured: 300 } });
  });

  it("holds for a much smaller allowance, and never cuts inside a row", () => {
    const { preview, said } = answer(ticketResult(10_000), 900);
    expect(estimateEnvironmentDataTokens(said.evidence.data)).toBeLessThanOrEqual(900);
    expect(preview.shown).toBeGreaterThan(0);
    for (const row of preview.rows) expect(row).toHaveLength(4);
    const long = answer(ticketResult(3, { rows: [ticketRow(0, { seats: "x ".repeat(5_000) }), ticketRow(1), ticketRow(2)] }), 900);
    expect(long.preview).toMatchObject({ captured: 3, shown: 0, rows: [] });
  });

  it("shows a list that fits whole, with no note", () => {
    const { preview } = answer(ticketResult(3));
    expect(preview).toMatchObject({ captured: 3, shown: 3 });
    expect(preview).not.toHaveProperty("note");
  });

  it("shows every column it may, asked for or not, the asked first, and says which column is the row's item", () => {
    const { preview } = answer(ticketResult(2));
    expect(preview.columns).toEqual([
      { name: "price", type: "number" },
      { name: TICKET_NAME, label: "Ticket name", type: "string" },
      { name: "seats", type: "string" },
      { name: "item", type: "node" }
    ]);
    expect(preview.asked).toEqual(["price"]);
    expect(preview.itemColumns).toEqual(["item"]);
    expect(preview.columnsCapturedButNotShown).toBe(1);
    expect(preview.rows[1]).toEqual([11, "Harbour tour 1", "1 left", JSON.stringify({ role: "row", text: "Harbour tour 1" })]);
  });

  it("never shows a hidden, secret or undeclared column, an unshown attribute, a ref or the client's list key", () => {
    const leftOut = { tested: [{ column: "staff", keptValues: ["staff-note-1"] }, { column: "price" }], leftOut: [{ row: ticketRow(7), failed: [0] }, { row: ticketRow(8), failed: [0, 1] }, { row: ticketRow(9), failed: [1], position: { part: 1, item: 9 } }] };
    const { said, runData, preview } = answer(ticketResult(50, { conditions: leftOut }));
    const range = environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 0, endIndexExclusive: 50 });
    const out = environmentRowsRange(runData, SCOPE, { run: `${preview.run}-left-out`, startIndex: 0, endIndexExclusive: 3 });
    for (const shown of [said, range, out]) for (const never of NEVER_SHOWN) expect(JSON.stringify(shown)).not.toMatch(never);
  });

  it("withholds a cell shaped like a credential, and no other, whatever an unshown attribute or a secret says", () => {
    const rows = [ticketRow(0, { seats: "sk-abcdef0123456789abcdef0123" }), ticketRow(1, { seats: "by screen/list/1" }), ticketRow(2, { seats: "staff-note-2" })];
    const { preview } = answer(ticketResult(3, { rows }));
    expect(JSON.stringify(preview)).not.toContain("sk-abcdef");
    expect(preview.rows.map((row) => row[1])).toEqual(["Harbour tour 0", "Harbour tour 1", "Harbour tour 2"]);
    expect(preview.rows.map((row) => row[2]).slice(1)).toEqual(["by screen/list/1", "staff-note-2"]);
  });

  it("says what each condition did and the values it read, as text Core's draft may carry, and none it may not show", () => {
    const conditions = { tested: [{ column: "price", keptValues: ["11", "12", "13", "14"] }, { column: "staff", keptValues: ["staff-note-1"] }, { column: "seats", keptValues: ["drawer sk-abcdef0123456789abcdef0123", "x".repeat(121)] }], leftOut: [{ row: ticketRow(7), failed: [0] }, { row: ticketRow(8), failed: [0, 2] }] };
    const { preview, said } = answer(ticketResult(3, { conditions }));
    expect(preview.conditions).toEqual([
      { condition: "price", held: 3, turnedDown: 2, readOnKept: ["11", "12", "13", "14"] },
      { condition: "condition 2", held: 5, turnedDown: 0 },
      { condition: "seats", held: 4, turnedDown: 1, readOnKept: ["x".repeat(121)] }
    ]);
    expect(JSON.stringify(said)).not.toMatch(/sk-abcdef|staff-note/u);
  });

  it("says every value a condition read while they fit its share of the allowance, and counts the rest", () => {
    const keptValues = Array.from({ length: 5_000 }, (_, index) => String(1_000 + index));
    const { preview, said } = answer(ticketResult(3, { conditions: { tested: [{ column: "price", keptValues }], leftOut: [{ row: ticketRow(7), failed: [0] }] } }), 2_000);
    const [condition] = preview.conditions as JsonObject[];
    const shown = condition!.readOnKept as string[];
    expect(shown.length).toBeGreaterThan(10);
    expect(shown).toEqual(keptValues.slice(0, shown.length));
    expect(condition!.moreReadOnKept).toBe(keptValues.length - shown.length);
    expect(estimateEnvironmentDataTokens(said.evidence.data)).toBeLessThanOrEqual(2_000);
  });

  it("says a name read as another column as an assumption, and one about a column it is not shown not at all", () => {
    const { preview } = answer(ticketResult(1, { assumptions: [{ path: "fields.0", written: "cost", column: "price", how: "nearest", score: 0.71 }, { path: "fields.1", written: "team", column: "staff", how: "nearest", score: 0.6 }] }));
    expect(preview.namesReadAsOtherColumns).toEqual([{ where: "fields.0", written: "cost", readAs: "price", how: "nearest", alike: 0.71 }]);
  });

  it("holds every row for the run, reading none but the ones it writes", () => {
    const data = ticketData(ticketResult(10_000));
    const tables = environmentRowTables(kioskEnvironment, data);
    expect(tables.rows.total).toBe(10_000);
    expect(tables.rows.cells(9_999)[1]).toBe("Harbour tour 9999");
  });
});

describe("core.show_more over rows", () => {
  it("reads any range, up to the last row, within the allowance", () => {
    const { runData, preview } = answer();
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 9_998, endIndexExclusive: 10_000 })).toMatchObject({
      ok: true,
      evidence: { captured: 10_000, range: { startIndex: 9_998, endIndexExclusive: 10_000 }, rows: [[expect.any(Number), "Harbour tour 9998", expect.any(String), expect.any(String)], [expect.any(Number), "Harbour tour 9999", expect.any(String), expect.any(String)]] }
    });
    const all = environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 0, endIndexExclusive: 10_000 }, 2_000);
    if (!all?.ok) throw new Error("no range");
    const rows = all.evidence.rows as JsonPrimitive[][];
    expect(estimateEnvironmentDataTokens(rows)).toBeLessThanOrEqual(2_000);
    expect(all.evidence).toMatchObject({ asked: { startIndex: 0, endIndexExclusive: 10_000 }, range: { startIndex: 0, endIndexExclusive: rows.length } });
    expect(String(all.evidence.note)).toContain(`startIndex ${rows.length}`);
  });

  it("reaches every row by going on from where each range ended", () => {
    const { runData, preview } = answer(ticketResult(1_000));
    const seen: unknown[] = [];
    for (let at = 0; at < 1_000; ) {
      const range = environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: at, endIndexExclusive: 1_000 }, 3_000);
      if (!range?.ok) throw new Error("no range");
      seen.push(...(range.evidence.rows as JsonPrimitive[][]).map((row) => row[1]));
      at = (range.evidence.range as { endIndexExclusive: number }).endIndexExclusive;
    }
    expect(seen).toEqual(Array.from({ length: 1_000 }, (_, index) => `Harbour tour ${index}`));
  });

  it("shows the first row asked for whatever it takes", () => {
    const { runData, preview } = answer(ticketResult(1, { rows: [ticketRow(0, { seats: "x ".repeat(5_000) })] }), 900);
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 0, endIndexExclusive: 1 }, 900)).toMatchObject({ ok: true, evidence: { range: { endIndexExclusive: 1 } } });
  });

  it("refuses a range outside the rows or of rows the run does not hold, and leaves the view's runs to the view", () => {
    const { runData, preview } = answer(ticketResult(3));
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 2, endIndexExclusive: 4 })).toMatchObject({ ok: false, code: "core.show_more.out_of_range" });
    expect(environmentRowsRange(runData, SCOPE, { run: "rows-9", startIndex: 0, endIndexExclusive: 1 })).toMatchObject({ ok: false, code: "core.show_more.unknown_rows" });
    expect(environmentRowsRange(runData, { ...SCOPE, flowId: "flow.2" }, { run: preview.run, startIndex: 0, endIndexExclusive: 1 })).toMatchObject({ ok: false });
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: "0" })).toMatchObject({ ok: false, code: "core.show_more.invalid" });
    expect(environmentRowsRange(runData, SCOPE, { run: "run-n1", startIndex: 0, endIndexExclusive: 1 })).toBeUndefined();
    expect(environmentRowsRange(runData, SCOPE, {})).toBeUndefined();
  });

  it("keeps each read's rows under its own id until the run lets them go", () => {
    const { runData, preview } = answer(ticketResult(3));
    const second = environmentDataAnswer({ environment: kioskEnvironment, data: ticketData(ticketResult(1)), runData, scope: SCOPE });
    expect((second.evidence.data as JsonObject).run).not.toBe(preview.run);
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 0, endIndexExclusive: 3 })).toMatchObject({ ok: true });
    runData.release(SCOPE);
    expect(environmentRowsRange(runData, SCOPE, { run: preview.run, startIndex: 0, endIndexExclusive: 3 })).toMatchObject({ ok: false });
  });
});

describe("the rows a read's conditions left out", () => {
  const leftOut = Array.from({ length: 4_000 }, (_, index) => ({ row: ticketRow(index, { price: 100 + index }), failed: [1] }));

  it("share one allowance with the kept rows, say how many more there are, and stay in reach", () => {
    const { said, runData, preview } = answer(ticketResult(10_000, { conditions: { tested: [{}, { column: "price" }], leftOut } }), 6_000);
    expect(estimateEnvironmentDataTokens(said.evidence)).toBeLessThanOrEqual(6_000 + 40);
    const [only] = (said.evidence.readRows as JsonObject).leftOutOnlyByThis as JsonObject[];
    const named = (only!.rows as JsonObject[]).length;
    expect(named).toBeGreaterThan(10);
    expect(only).toMatchObject({ condition: "price", conditionIndex: 1, rowsNotShown: 4_000 - named });
    expect(preview.shown).toBe(MODEL_VIEW_PREVIEW_ROWS);
    expect(preview.leftOutByConditions).toEqual({ total: 4_000, run: `${preview.run}-left-out` });
    expect(environmentRowsRange(runData, SCOPE, { run: `${preview.run}-left-out`, startIndex: 3_999, endIndexExclusive: 4_000 })).toMatchObject({ ok: true, evidence: { rows: [[4_099, "Harbour tour 3999", "39 left", expect.any(String), "2"]] } });
  });
});
