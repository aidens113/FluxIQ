// Rows a client streams are read by one reader whoever made the call: a model's
// call, a step run again and a saved step hold the same rows, whole, and rows
// nobody can read back fail as a read that failed on every one of them.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../../../../engine/automation/records/source/index.ts";
import { automationStudioEvidenceBuildScope } from "../../../../../runtime/llm/index.ts";
import { memoryCaptures } from "../../../data/tests/memory-captures.ts";
import { streamedAnswer } from "../../../data/tests/streamed-answer.ts";
import { TICKET_NAME, ticketResult } from "../../../data/tests/ticket-data.ts";
import type { EnvironmentDataCaptures } from "../../../data/index.ts";
import { busyKiosk, busyScreen } from "./busy-kiosk.ts";

const ROWS = 40;
const PROJECT = "project.kiosk";

async function streaming(over: { reader?: EnvironmentDataCaptures["reader"]; available?: boolean } = {}) {
  const { writer, reader } = memoryCaptures();
  const payload = await streamedAnswer(ticketResult(ROWS), writer);
  const asked: string[] = [];
  const captures: EnvironmentDataCaptures = {
    available: () => over.available ?? true,
    reader: over.reader ?? ((projectId) => {
      asked.push(projectId);
      return reader;
    }),
    open: async () => Promise.reject(new Error("rows a client streamed are kept already"))
  };
  const kiosk = busyKiosk({ captures });
  kiosk.client.sendView(busyScreen());
  kiosk.answers(() => ({ status: "answered", result: { commandId: "command", status: "succeeded", payload } }));
  return { kiosk, asked };
}

/** One read by each way it is made: its rows, or why there are none. */
async function rowsOf(path: "live" | "replay" | "saved", made: Awaited<ReturnType<typeof streaming>>, projectId: string | undefined = PROJECT) {
  const { kiosk } = made;
  if (path === "saved") {
    const outcome = await kiosk.context.dispatch({ outputId: "kiosk.read", parameters: {}, ...(projectId === undefined ? {} : { projectId }) });
    return { rows: outcome.payload.data as JsonObject[] | undefined, outcome, code: outcome.error };
  }
  const answer = path === "live" ? await kiosk.run("kiosk.read", {}) : await kiosk.replay("kiosk.read", {});
  return { rows: answer.outputs?.rows as JsonObject[] | undefined, answer, code: answer.evidence.code };
}

describe.each(["live", "replay", "saved"] as const)("rows a client streamed, read %s", (path) => {
  it("are every row whole, with no secret value and no ref, read from the project's own captures", async () => {
    const made = await streaming();
    const { rows, answer, outcome } = await rowsOf(path, made);
    expect(rows).toHaveLength(ROWS);
    expect(rows![ROWS - 1]).toMatchObject({ [TICKET_NAME]: `Harbour tour ${ROWS - 1}`, item: { rowNode: { attributes: { text: `Harbour tour ${ROWS - 1}` } } } });
    expect(JSON.stringify(rows)).not.toMatch(/SECRET-|PIN-7F3Q|"r-\d/u);
    expect(made.asked).toEqual([PROJECT]);
    if (answer) {
      expect(answer.evidence).not.toHaveProperty("code");
      expect(automationStudioDatasetCaptureData.of(answer)).toMatchObject({ recordsCapture: { captureId: "capture.1" }, sourceState: "complete" });
      expect(JSON.stringify(answer.evidence)).not.toMatch(/SECRET-|staff-note|gate-mark|PIN-7F3Q/u);
    }
    if (outcome) {
      expect(outcome).toMatchObject({ status: "succeeded", capture: { recordsCapture: { captureId: "capture.1" }, sourceState: "complete" } });
      expect(outcome.payload.records).toEqual(rows);
      // The raw stream is never what a step hands on: its secret columns are still in it.
      expect(outcome.payload).not.toHaveProperty("recordsCapture");
    }
  });

  it("that cannot be read back are a read that failed, and throw nothing", async () => {
    const gone: EnvironmentDataCaptures["reader"] = () => ({ getReceipt: async () => null, async *chunks() {} });
    const broken: EnvironmentDataCaptures["reader"] = () => { throw new Error("the disk is gone"); };
    for (const over of [{ reader: gone }, { reader: broken }, { available: false }]) {
      const { rows, code, answer, outcome } = await rowsOf(path, await streaming(over));
      expect(rows).toBeUndefined();
      expect(code).toBe("environment.data_capture_unread");
      expect(answer?.failure ?? outcome?.failure).toMatchObject({ category: "output_not_observed", code: "environment.data_capture_unread", retryable: false });
      expect(JSON.stringify(answer ?? outcome)).not.toContain("disk is gone");
    }
  });
});

describe("a saved step's project", () => {
  it("outside every project reads no capture of anybody's", async () => {
    const made = await streaming();
    expect(automationStudioEvidenceBuildScope()).toBeUndefined();
    const outcome = await made.kiosk.context.dispatch({ outputId: "kiosk.read", parameters: {} });
    expect(outcome).toMatchObject({ status: "failed", error: "environment.data_capture_unread" });
    expect(made.asked).toEqual([]);
  });
});
