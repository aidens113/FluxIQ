// A task that acts on "records" and asks for none may declare itself action-only (t1144, WE-5). Core used to read the words
// "records", "rows" and "columns" out of the person's sentence and refuse that declaration with "An explicit records/data-output
// requirement cannot be replaced by action-only N/A", so a task about an environment's own records could not say so. Whether a
// task asks for data is its declaration (`core.set_result_processing`) and its outputs (`requiresDataOutput`), never its words.
import { expect, it } from "vitest";
import { automationStudioAnswerFirstTaskProcessing } from "../../result-processing/index.ts";
import { automationStudioAnswerFirstResultFeed } from "../index.ts";

const GOAL = "Pause every one of the records that owes at least 5, and some records are entered on two rows; pause each of those rows. There are no columns to give back.";
const feed = (requiresDataOutput?: true) => automationStudioAnswerFirstResultFeed({
  instructionText: GOAL,
  readRowsKey: "read.extracted",
  processing: automationStudioAnswerFirstTaskProcessing({ instructionText: GOAL, declared: {}, kept: undefined, legacy: false })!,
  ...(requiresDataOutput ? { requiresDataOutput } : {})
});

it("accepts an action-only declaration for a goal that uses the words of rows", () => {
  expect(feed().amendProcessing(null, "The task pauses records and asks for no data back.")).toEqual({ ok: true, changed: true });
});

it("still refuses it where the task's outputs declare rows", () => {
  expect(feed(true).amendProcessing(null, "The task pauses records.")).toMatchObject({ ok: false, reason: expect.stringContaining("action-only N/A") });
});
