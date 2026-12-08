// The pages a result's rows were read from, as the judge is shown them (`../read-pages-shown.ts`): an entry per
// read for a result made of rows, none for one with no rows, a credential-shaped address withheld, the question
// saying what the entry is, and the digest moving with it. A parish hall's bookings, no realistic scenario's site.
import { captureFixture } from "../../../../engine/automation/records/source/tests/fixtures.ts";
import { automationStudioDatasetCaptureData } from "../../../../engine/automation/records/source/index.ts";
import { describe, expect, it } from "vitest";
import { automationStudioFlowLessJudgedSummary } from "../judged-summary.ts";
import { AUTOMATION_STUDIO_FLOW_LESS_QUESTION } from "../question.ts";
import { automationStudioFlowLessSummaryDigest } from "../summary-digest.ts";
import type { AutomationStudioFlowLessSummary } from "../types.ts";

const ROWS = { totalRows: 5, truncated: false, columns: [{ id: "slot", label: "slot" }], rows: [1, 2, 3, 4, 5].map((n) => ({ slot: `Slot ${n}` })) };
const READS = [
  { where: "http://127.0.0.1:5000/bookings?month=may", place: "page=1", kept: 2 },
  { where: "http://127.0.0.1:5000/bookings?month=may", place: "page=2", kept: 3 }
];
const summary = (more: Partial<AutomationStudioFlowLessSummary>): AutomationStudioFlowLessSummary => ({ instructions: "List the free slots in May.", acts: [], endView: { after: "end", view: { page: "URL /bookings?month=may&page=3" } }, ...more });
const sentOf = (value: AutomationStudioFlowLessSummary) => automationStudioFlowLessJudgedSummary(value, []).sent as unknown as Record<string, unknown>;

describe("the pages a result's rows were read from", () => {
  it("shows one entry per read, with where it read and how many rows it kept", () => {
    expect(sentOf(summary({ rows: ROWS, readPages: READS })).readPages).toEqual(READS);
  });

  it("shows none for a result with no rows, whatever was read", () => {
    expect(sentOf(summary({ readPages: READS }))).not.toHaveProperty("readPages");
    expect(sentOf(summary({ rows: ROWS }))).not.toHaveProperty("readPages");
  });

  it("withholds a credential-shaped address and says the summary is withheld", () => {
    const secret = "sk-abcdef1234567890abcdef1234";
    const judged = automationStudioFlowLessJudgedSummary(summary({ rows: ROWS, readPages: [{ where: `http://127.0.0.1:5000/bookings?key=${secret}`, kept: 5 }] }), []);
    expect(JSON.stringify(judged.sent)).not.toContain(secret);
    expect(judged.read.withheld).toBe(true);
  });

  it("says what the entry is in the question, and the digest moves with it", () => {
    expect(AUTOMATION_STUDIO_FLOW_LESS_QUESTION).toContain("readPages lists the reads the rows in recordSets came from");
    expect(automationStudioFlowLessSummaryDigest(summary({ rows: ROWS, readPages: READS }))).not.toBe(automationStudioFlowLessSummaryDigest(summary({ rows: ROWS })));
  });

  it("shows every read, however many, and every address, place and left-out label whole", () => {
    const reads = Array.from({ length: 55 }, (_, index) => ({ where: `http://127.0.0.1:5000/bookings?month=may&page=${index}&${"q".repeat(320)}`, place: `page=${index} ${"p".repeat(120)}`, kept: 1 }));
    const shown = sentOf(summary({ rows: ROWS, readPages: reads }));
    expect(shown.readPages).toEqual(reads);
    expect(shown).not.toHaveProperty("readPagesNotShown");
  });

  it("shows a 300-character left-out label whole", () => {
    const label = `Seat ${"A".repeat(295)}`;
    expect(label.length).toBe(300);
    const read: NonNullable<AutomationStudioFlowLessSummary["readPages"]>[number] = { where: "http://127.0.0.1:5000/seats", kept: 1, leftOut: { sets: [{ kind: "alone", conditions: [0], rows: [{ seat: label }] }] } };
    const pages = sentOf(summary({ rows: ROWS, readPages: [read] })).readPages as { leftOut?: { rows: string[] }[] }[];
    expect(JSON.stringify(pages[0]!.leftOut)).toContain(label);
  });

  it("keeps readPages.keptRows, non-zero sourcePreview counts, and ordered rowPreviews when asked column names alias raw keys (Bigbox Wave 7)", () => {
    const fixture = captureFixture(['{"a_span":"Alpha"}']);
    const p1 = { source: "read.1", step: "reader", position: 1, version: 1, conditions: [], fields: {}, listKey: "list.bb", place: "page=1", kept: 2, rows: [{ a_span: "Alpha Towel", div_price: "$8.97" }, { a_span: "Beta Towel", div_price: "$10.47" }], sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "complete" as const }, sourceStage: "read" as const };
    const p2 = { source: "read.2", step: "reader", position: 2, version: 1, conditions: [], fields: {}, listKey: "list.bb", place: "page=2", kept: 1, rows: [{ a_span: "Gamma Towel", div_price: "$14.47" }], sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "complete" as const }, sourceStage: "read" as const };
    automationStudioDatasetCaptureData.stage(p1, "read");
    automationStudioDatasetCaptureData.stage(p2, "read");
    const sent = sentOf(summary({
      rows: { totalRows: 2, truncated: false, columns: [{ id: "name", label: "name" }, { id: "price", label: "price" }], rows: [{ name: "Alpha Towel", price: "$8.97" }, { name: "Gamma Towel", price: "$14.47" }] },
      readPages: [
        { where: "http://127.0.0.1:5000/search?q=towels", place: "page=1", kept: 2, rows: [{ a_span: "Alpha Towel", div_price: "$8.97" }, { a_span: "Beta Towel", div_price: "$10.47" }] },
        { where: "http://127.0.0.1:5000/search?q=towels", place: "page=2", kept: 1, rows: [{ a_span: "Gamma Towel", div_price: "$14.47" }] }
      ],
      resultEvidence: { pages: [p1, p2], coverage: [], working: [], looks: [] }
    }));
    const pages = (sent.resultEvidence as { pages: Array<Record<string, unknown>> }).pages;
    expect(pages[0]).toMatchObject({
      rows: [],
      sourceStage: "read",
      sourcePreview: { totalCount: 2, shownCount: 0, omittedCount: 2, requiresInspection: true, stage: "read" },
      rowPreviews: [{ index: 1, label: "Alpha Towel" }, { index: 2, label: "Beta Towel" }]
    });
    expect(pages[1]).toMatchObject({
      rows: [],
      sourceStage: "read",
      sourcePreview: { totalCount: 1, shownCount: 0, omittedCount: 1, requiresInspection: true, stage: "read" },
      rowPreviews: [{ index: 1, label: "Gamma Towel" }]
    });
    expect(sent.readPages).toMatchObject([
      { place: "page=1", kept: 2, keptRows: ["Alpha Towel", "Beta Towel"] },
      { place: "page=2", kept: 1, keptRows: ["Gamma Towel"] }
    ]);
  });

  it("prefers declared processing column and dense non-identifier fallback over sparse/locator columns and includes where markers (Bigbox Wave 8)", () => {
    const fixture = captureFixture(['{"a_span":"Alpha"}']);
    const p1 = { source: "read.1", step: "reader", position: 1, version: 1, conditions: [], fields: {}, listKey: "list.bb", place: "page=1", kept: 3, rows: [{ span_1: "Best seller", a_url: "https://example.invalid/ip/1", a_span: "Item One", div_badge: "Sponsored" }, { span_1: null, a_url: "https://example.invalid/ip/2", a_span: "Item Two", div_badge: null }, { span_1: null, a_url: "https://example.invalid/ip/3", a_span: "Item Three", div_badge: "Sponsored" }], sourceCapture: { recordsCapture: fixture.ref, datasetCaptures: [fixture.receipt], sourceState: "complete" as const }, sourceStage: "read" as const };
    automationStudioDatasetCaptureData.stage(p1, "read");
    const sent = sentOf(summary({
      rows: { totalRows: 2, truncated: false, columns: [{ id: "title", label: "Title" }], rows: [{ title: "Item One" }, { title: "Item Two" }] },
      readPages: [
        { where: "https://example.invalid/s", place: "page=1", kept: 3, rows: p1.rows }
      ],
      resultEvidence: {
        pages: [p1],
        coverage: [],
        working: [],
        looks: [],
        processing: {
          declared: { columns: ["title"], where: [{ field: "div_badge", is: "absent" }], declaration: { version: 1, revision: 1, source: "s".repeat(64), bindings: { title: "a_span" } } },
          collected: 3, leftOut: 1, repeats: 0, cut: 0, kept: 2, filters: []
        }
      }
    }));
    const pages = (sent.resultEvidence as { pages: Array<Record<string, unknown>> }).pages;
    expect(pages[0]!.rowPreviews).toEqual([
      { index: 1, label: "Item One", markers: { div_badge: "Sponsored" } },
      { index: 2, label: "Item Two" },
      { index: 3, label: "Item Three", markers: { div_badge: "Sponsored" } }
    ]);
    // Fallback without declared binding also skips sparse span_1 (1/3) and raw locator a_url in favor of dense a_span:
    const noBinding = sentOf(summary({
      rows: { totalRows: 2, truncated: false, columns: [{ id: "name", label: "name" }], rows: [{ name: "Item One" }, { name: "Item Two" }] },
      readPages: [{ where: "https://example.invalid/s", place: "page=1", kept: 3, rows: p1.rows }]
    }));
    expect((noBinding.readPages as Array<{ keptRows: string[] }>)[0]!.keptRows).toEqual(["Item One", "Item Two", "Item Three"]);
  });

  it("summarizes superseded carried and replaced working reads while retaining active metadata (Auction Wave 8)", () => {
    const hugeRows = Array.from({ length: 30 }, (_, index) => ({ title: `Old Item ${index}`, desc: "raw ".repeat(40) }));
    const oldWorking = { source: "old.read", step: "old_reader", position: 2, version: 1, conditions: [], fields: {}, listKey: "list.old", place: "page=1", kept: 30, rows: hugeRows, carried: true };
    const replacedWorking = { source: "prev.read", step: "prev_reader", position: 3, version: 1, conditions: [], fields: {}, listKey: "list.prev", place: "page=1", kept: 30, rows: hugeRows };
    const activePage = { source: "new.read", step: "new_reader", position: 8, version: 1, conditions: [], fields: {}, listKey: "list.new", place: "page=1", kept: 5, rows: [{ title: "Auction 1" }] };
    const sent = sentOf(summary({
      rows: { totalRows: 1, truncated: false, columns: [{ id: "title", label: "Title" }], rows: [{ title: "Auction 1" }] },
      resultEvidence: {
        pages: [activePage],
        coverage: [],
        working: [oldWorking, replacedWorking],
        looks: [],
        sourceReplacements: { version: 1, receipts: [{ kind: "collection", from: [{ source: "prev.read", step: "prev_reader", version: 1 }], to: [{ source: "new.read", step: "new_reader", version: 1 }] }] }
      }
    }));
    const working = (sent.resultEvidence as { working: Array<Record<string, unknown>> }).working;
    expect(working).toHaveLength(2);
    expect(working[0]).toMatchObject({ step: "old_reader", listKey: "list.old", kept: 30, carried: true, superseded: true, rowsOmitted: 30 });
    expect(working[0]).not.toHaveProperty("rows");
    expect(working[1]).toMatchObject({ step: "prev_reader", listKey: "list.prev", kept: 30, superseded: true, rowsOmitted: 30 });
    expect(working[1]).not.toHaveProperty("rows");
  });

  it("compacts all Flow-replayed non-active working entries under judgeEvidenceVersion 1 regardless of replacement receipts (arXiv Wave 10)", () => {
    const fiftyRows = Array.from({ length: 50 }, (_, index) => ({
      title: `Paper ${index} ${"abstract ".repeat(280)}`,
      url: `https://example.invalid/abs/${index}`
    }));
    const flowReplayedWorking = {
      source: "node.bootstrap.main.s14.attempt.10",
      datasetId: "records.read_list.abc",
      step: "step14.read_results",
      version: 1,
      position: 14,
      conditions: [],
      fields: {},
      listKey: "list.search_results",
      place: "https://example.invalid/search",
      kept: 50,
      rows: fiftyRows
    };
    const activeDetail = {
      source: "node.bootstrap.main.s17.attempt.10",
      datasetId: "records.read.def",
      step: "step17.read_detail",
      version: 1,
      position: 17,
      conditions: [],
      fields: {},
      kept: 1,
      rows: [{ title: "Paper 0", summary: "concise" }]
    };
    const sent = automationStudioFlowLessJudgedSummary(
      summary({
        rows: { totalRows: 1, truncated: false, columns: [{ id: "title", label: "Title" }], rows: [{ title: "Paper 0" }] },
        resultEvidence: { pages: [activeDetail], coverage: [], working: [flowReplayedWorking], looks: [] }
      }),
      [],
      { judgeEvidenceVersion: 1 }
    ).sent as unknown as Record<string, unknown>;
    const working = (sent.resultEvidence as { working: Array<Record<string, unknown>> }).working;
    expect(working).toHaveLength(1);
    expect(working[0]).toEqual({
      step: "step14.read_results",
      position: 14,
      listKey: "list.search_results",
      place: "https://example.invalid/search",
      kept: 50,
      rowsOmitted: 50
    });
    expect(working[0]).not.toHaveProperty("rows");
    expect(JSON.stringify(sent).length).toBeLessThan(10_000);
  });
});
