// @fluxiq-test-group real-sql
// An environment made with `defineEnvironment` returns data, end to end (`./ticket-office.ts`), through
// the real FluxNode runner with a scripted model (`./ticket-office-lane.ts`): a read of thousands of rows
// comes back typed and whole, with no hidden or secret value shown; the Flow replays with no call on moved
// rows and after a host restart; the offline engine runs the read's recording; a drafted repeat acts on
// each row's own node; and an answer that is not rows is never an empty success.
//
// Model calls are counted per run: E the decisions, J the judge calls, and `of` every request of any kind.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../core/index.ts";
import { kioskComplete, type KioskDecision } from "../../tests/kiosk-fluxnode-lane.ts";
import { environmentColumnId } from "../data/index.ts";
import { desk, HIDDEN, holdDesks, readOn, register, SECRET } from "./ticket-office.ts";
import { OFFICE_OWNER, officeAction, officeLane, officeSpec, type OfficeLane, type OfficeRun, type OfficeWorld } from "./ticket-office-lane.ts";

vi.setConfig({ testTimeout: 600_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ROWS = 3000;
const READ = officeAction("read-1", "read");
const TICKET_NAME = environmentColumnId("Ticket name");
/** The task asks for the columns it names, in the order the register has. */
const DECLARE: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: { columns: [TICKET_NAME, "price", "seats"] }, why: "The task asks for every ticket with its name, price and seats." } };
const LISTED = kioskComplete("Listed every ticket.");

const callsOf = (run: OfficeRun): string => `E${run.decisions.length} J${run.judgeCalls.length} of ${run.asked.length}`;
const ticketsOf = (run: OfficeRun): JsonObject[] => (run.result.outputs as { tickets: JsonObject[] }).tickets;
const tickets = (count: number): JsonObject[] => Array.from({ length: count }, (_, index) => ({ "Ticket name": `Harbour tour ${index}`, price: 10 + (index % 7), seats: `${index % 40} left` }));
const office = (count: number, start?: string): OfficeWorld => ({ screens: { desk: desk("first"), "desk-moved": desk("moved") }, on: [readOn("desk", register(count, "first")), readOn("desk-moved", register(count, "moved"))], ...(start === undefined ? {} : { start }) });

/** A scripted decision, and what the model had been sent when it made it. */
function reading(decision: JsonObject): [sent: () => string, decide: KioskDecision] {
  let sent = "";
  return [() => sent, (request) => {
    sent = JSON.stringify(request.context);
    return decision;
  }];
}

/** Nothing the model was sent, and nothing the run came back with, holds a value that is hidden, undeclared or secret. */
function expectNothingHeldBack(run: OfficeRun): void {
  for (const shown of [JSON.stringify(run.asked), JSON.stringify(run.result), JSON.stringify(run.events)]) {
    expect(shown).not.toMatch(SECRET);
    expect(shown).not.toMatch(HIDDEN);
  }
}

/** The rows of the run's one answer dataset, read back page by page. */
async function datasetRows(lane: OfficeLane, run: OfficeRun): Promise<JsonObject[]> {
  const datasets = lane.fluxiq().programs.automationStudio.runDatasets;
  expect(run.result.datasets).toHaveLength(1);
  const { datasetId, runId } = run.result.datasets![0] as { datasetId: string; runId: string };
  const rows: JsonObject[] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof datasets.getRunDatasetPage>> = await datasets.getRunDatasetPage({ projectId: run.result.projectId!, runId, datasetId, limit: 200, ...(cursor === null ? {} : { cursor }) });
    rows.push(...page!.rows);
    cursor = page!.nextCursor;
  } while (cursor !== null);
  return rows;
}

async function savedSteps(lane: OfficeLane, name: string): Promise<{ actionId: string; input: JsonObject; ranWith?: JsonObject }[]> {
  const exported = await lane.fluxNodes().exportFlow(OFFICE_OWNER, name, { pin: false });
  if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
  return (exported.value.flow.saved as unknown as { steps: { actionId: string; disposition: string; input: JsonObject; ranWith?: JsonObject }[] }).steps.filter((step) => step.disposition === "kept" && step.actionId.startsWith("office."));
}

describe("a read of thousands of rows", () => {
  it("returns every row typed, and the Flow returns the same rows with no call, on moved rows and after a restart", async () => {
    const lane = await officeLane(cleanups, office(ROWS));
    const [shown, declaring] = reading(DECLARE);
    const first = await lane.run({ spec: officeSpec() }, { script: [READ, declaring, LISTED] });

    expect(first.result).toMatchObject({ status: "achieved", path: "explored", verdict: { label: "confirmed", by: "judge" } });
    expect(ticketsOf(first)).toEqual(tickets(ROWS));
    expect(callsOf(first)).toBe("E3 J1 of 4");
    // The model read a preview that says how many there are; the rows are in no request whole.
    expect(shown()).toContain("Harbour tour 0");
    expect(shown()).toContain(`"captured":${ROWS}`);
    expect(shown()).not.toContain(`Harbour tour ${ROWS - 1}`);
    expectNothingHeldBack(first);
    // The run's dataset holds every row.
    expect(await datasetRows(lane, first)).toEqual(tickets(ROWS).map(({ "Ticket name": name, ...row }) => ({ [TICKET_NAME]: name, ...row })));
    // The offline engine ran the Flow on the exploration's recording, read and all, with no call.
    expect(first.result.offline).toMatchObject({ ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 });
    // The step is saved with where its rows go; the call a model is shown again is not.
    const [read, ...others] = await savedSteps(lane, "office.register");
    expect(others).toEqual([]);
    expect(read).toMatchObject({ actionId: "office.read", input: { parameters: {} }, ranWith: { parameters: { recordOutput: { recordsPath: "records", writeMode: "append" } } } });

    for (const world of [undefined, office(ROWS, "desk-moved")]) {
      if (world) await lane.restart(world);
      const replayed = await lane.run({ name: "office.register", options: { judge: "off" } });
      expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 } });
      expect(callsOf(replayed)).toBe("E0 J0 of 0");
      expect(ticketsOf(replayed)).toEqual(tickets(ROWS));
      expect(await datasetRows(lane, replayed)).toHaveLength(ROWS);
      expectNothingHeldBack(replayed);
      // The record output is Core's: the client was asked for the read and nothing else.
      expect(lane.client().performed().map(({ action, params }) => [action, params])).toEqual(world ? [["read", {}]] : [["read", {}], ["read", {}]]);
    }
    const judged = await lane.run({ name: "office.register" });
    expect(judged.result).toMatchObject({ status: "achieved", path: "replayed", verdict: { label: "confirmed", by: "judge" } });
    expect(callsOf(judged)).toBe("E0 J1 of 1");
    expectNothingHeldBack(judged);
  });
});

describe("a read whose rows its client streams", () => {
  const COUNT = 60;

  it("returns every row typed, live and where a pass makes it again, passes offline on its recording, and its Flow returns the same rows with no call, on moved rows and after a restart", async () => {
    const lane = await officeLane(cleanups, { ...office(COUNT), streams: true });
    const [shown, declaring] = reading(DECLARE);
    const [passed, again] = reading(LISTED);
    const first = await lane.run({ spec: officeSpec() }, { script: [READ, declaring, { kind: "tool_call", callId: "forward", toolId: "core.run_flow", input: { from: 2 } }, again] });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored", offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    expect(callsOf(first)).toBe("E4 J1 of 5");
    expect(lane.streamed()).toBe(2);
    expect(passed()).toContain(`"passed":true`);
    expect(shown()).toContain(`"captured":${COUNT}`);
    expect(ticketsOf(first)).toEqual(tickets(COUNT));
    expectNothingHeldBack(first);

    for (const world of [undefined, { ...office(COUNT, "desk-moved"), streams: true as const }]) {
      if (world) await lane.restart(world);
      const replayed = await lane.run({ name: "office.register", options: { judge: "off" } });
      expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 } });
      expect(callsOf(replayed)).toBe("E0 J0 of 0");
      expect(ticketsOf(replayed)).toEqual(tickets(COUNT));
      expect(await datasetRows(lane, replayed)).toHaveLength(COUNT);
      expectNothingHeldBack(replayed);
    }
  });
});

describe("a repeat over a read's rows", () => {
  const COUNT = 4;
  const world = (layout: "first" | "moved"): OfficeWorld => {
    const { screens, on } = holdDesks(COUNT, layout, layout);
    return { screens, on: [...on, ...Object.keys(screens).map((screen) => readOn(screen, register(COUNT, layout)))], start: `${layout}-0` };
  };
  const held = (lane: OfficeLane): string[] => lane.client().performed().filter(({ action }) => action === "hold").map(({ refs }) => refs.target!);

  it("acts once on each row's own node, returns the rows, and replays the same on moved rows with no call", async () => {
    const lane = await officeLane(cleanups, world("first"));
    const spec = officeSpec({ name: "office.hold", goal: "Hold every ticket of the register, and list them with ticket name, price and seats." });
    const first = await lane.run({ spec }, { script: [
      READ,
      { kind: "tool_call", callId: "hold-row", toolId: "core.run_node", input: { node: "office.hold", parameters: { target: { $row: "item" } }, consequences: [], write: true } },
      { kind: "amend_draft", amendments: [{ step: 3, change: "repeat", over: 2 }] },
      { kind: "tool_call", callId: "forward", toolId: "core.run_flow", input: { from: 2 } },
      DECLARE,
      kioskComplete("Held and listed every ticket.")
    ] });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored", offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    expect(callsOf(first)).toBe("E6 J1 of 7");
    expect(held(lane)).toEqual([0, 1, 2, 3].map((index) => `r-ticket-${index}`));
    expect(ticketsOf(first)).toEqual(tickets(COUNT));
    expectNothingHeldBack(first);

    await lane.restart(world("moved"));
    const replayed = await lane.run({ name: "office.hold", options: { judge: "off" } });
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(callsOf(replayed)).toBe("E0 J0 of 0");
    expect(held(lane)).toEqual([0, 1, 2, 3].map((index) => `r-ticket-${index}-moved`));
    expect(ticketsOf(replayed)).toEqual(tickets(COUNT));
    expectNothingHeldBack(replayed);
  });
});

describe("a read whose answer is not the rows asked for", () => {
  const { rows: _rows, ...streamed } = register(2, "first");
  /** What came back, what the model is told of it while it explores, and what a saved Flow's run says of it. */
  const answers: [name: string, data: unknown, explored: string, saved: string][] = [
    ["malformed", { ...register(2, "first"), coverage: {} }, "environment.data_malformed", "environment.data_malformed"],
    ["streamed, and not there to read back", { ...streamed, recordsCapture: { version: 1, captureId: "c", datasetId: "d" } }, "environment.data_capture_unread", "environment.data_capture_unread"],
    ["empty", register(0, "first"), "answer_first.processing_empty", "0 rows over 1 part"],
    ["one object", { total: 4, note: "four tickets" }, "the draft has no read step", "record_output.records_missing"]
  ];

  it.each(answers)("%s: is told to the model and never ends achieved", async (_name, data, told) => {
    const lane = await officeLane(cleanups, { screens: { desk: desk("first") }, on: [readOn("desk", data)] });
    const [last, telling] = reading(LISTED);
    const run = await lane.run({ spec: officeSpec() }, { script: [READ, DECLARE, LISTED, telling] });
    expect(run.result.status).toBe("stopped");
    expect(last()).toContain(told);
    expect(run.judgeCalls).toEqual([]);
  });

  it.each(answers)("%s: on a saved Flow, is no result, and what it was is said", async (_name, data, _told, said) => {
    const lane = await officeLane(cleanups, office(3));
    const first = await lane.run({ spec: officeSpec() }, { script: [READ, DECLARE, LISTED] });
    expect(first.result.status).toBe("achieved");
    await lane.restart({ screens: { desk: desk("first") }, on: [readOn("desk", data)] });
    const run = await lane.run({ name: "office.register", options: { judge: "off" } });
    expect(run.result.status).toBe("stopped");
    expect(ticketsOf(run)).toEqual([]);
    expect(JSON.stringify([run.events, run.asked.map(({ context }) => context)])).toContain(said);
  });
});
