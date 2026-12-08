// What a round is told after a saved Flow's run failed on a step (t870): running a saved step that
// acts lastingly again only checks it (`runtime/llm/node-tools/rerun-check.ts`), so "fix that step"
// alone sends a model down a rerun that does nothing.

import { describe, expect, it } from "vitest";
import { AutomationStudioAttemptActRecord } from "../../../../../../runtime/answer-first/act-record/index.ts";
import { automationStudioAnswerFirstResultFeed } from "../../result-feed/index.ts";
import { automationStudioAnswerFirstTaskProcessing } from "../../result-processing/index.ts";
import { automationStudioAnswerFirstRoundNote } from "../round-note.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../state.ts";

const runThatFailed = (failing: { position: number; happened: string; pageNow?: { page?: string } } | undefined) => ({
  route: { kind: "run", notes: [] },
  flowRun: { outcome: { kind: "ran", steps: [{ position: 1, ran: true }], ...(failing ? { failing } : {}) } },
  record: new AutomationStudioAttemptActRecord(),
  tried: { data: () => ({ tried: [], approaches: 0 }) },
  result: { rows: () => ({ totalRows: 0, columns: [] }) },
  completion: { state: {} }
}) as unknown as AutomationStudioAnswerFirstAttemptRun;

describe("the note on a failed saved step", () => {
  const happened = (run: AutomationStudioAnswerFirstAttemptRun) => (automationStudioAnswerFirstRoundNote(run, undefined)?.flowRun as { happened: string }).happened;

  it("says what happened first, and then how a changed step gets run", () => {
    const said = happened(runThatFailed({ position: 3, happened: "That step's control was not found." }));
    expect(said.startsWith("That step's control was not found. The environment is as that step left it.")).toBe(true);
    expect(said).toMatch(/only checks it when it acts lastingly, and does nothing/u);
    expect(said).toMatch(/write the changed step as a new step, drop the old one, and then run forward/u);
  });

  it("names no site, no tool and no parameter", () => {
    const said = happened(runThatFailed({ position: 3, happened: "" }));
    expect(said).not.toMatch(/core\.|run_node|amend|rerun|write:|library|loan|renew|card/iu);
    expect(said).not.toMatch(/\b(page|site|browser|click|url)\b/iu);
  });

  it("tells a stop on an unseen effect as the environment was read at handoff, never as the step left it (t1088)", () => {
    const run = runThatFailed({ position: 3, happened: "The step's effect was not seen.", pageNow: { page: "shop.example" } });
    const said = happened(run);
    expect(said.startsWith("The step's effect was not seen. What the environment shows was read again as the run stopped, and it does not show what this step brought; it shows shop.example.")).toBe(true);
    expect(said).not.toMatch(/as that step left it/u);
    expect(said).toMatch(/write the changed step as a new step, drop the old one, and then run forward/u);
  });

  it("still says it was read again when it has no name to give", () => {
    const said = happened(runThatFailed({ position: 3, happened: "x.", pageNow: {} }));
    expect(said).toMatch(/does not show what this step brought\. Look at it as it is now/u);
    expect(said).not.toMatch(/as that step left it/u);
  });

  it("says nothing of it where the run stopped on no step", () => {
    expect(happened(runThatFailed(undefined))).not.toMatch(/new step/u);
  });
});

describe("the note on a list that started over or got smaller", () => {
  const withRows = (rows: object) => ({ ...runThatFailed(undefined), result: { rows: () => ({ totalRows: 3, columns: [{ id: "title", label: "Title" }], ...rows }) } }) as unknown as AutomationStudioAnswerFirstAttemptRun;
  const kept = (run: AutomationStudioAnswerFirstAttemptRun) => automationStudioAnswerFirstRoundNote(run, undefined)?.rowsKept as Record<string, unknown>;

  it("says the latest read replaced the list, and that it got smaller, in words that name no site and no task", () => {
    const told = kept(withRows({ startedOver: true, fewerThanEarlier: { earlierRows: 5 } }));
    expect(String(told.startedOver)).toMatch(/replaced what an earlier read of it held/u);
    expect(told.fewerThanEarlier).toMatchObject({ earlierRows: 5 });
    expect(JSON.stringify(told)).not.toMatch(/library|loan|renew|card|core\./iu);
  });

  it("says nothing of either while the list carried on", () => {
    expect(kept(withRows({}))).toEqual({ totalRows: 3, columns: ["title"] });
  });
});

describe("the note on saved steps that did not assemble", () => {
  const repairing = (issues?: readonly { code: string; step?: number; said?: string }[]) => ({
    ...runThatFailed(undefined), flowRun: undefined,
    route: { kind: "repair", notes: [], why: "", saved: {}, ...(issues ? { issues } : {}) }
  }) as unknown as AutomationStudioAnswerFirstAttemptRun;
  const told = (run: AutomationStudioAnswerFirstAttemptRun) => automationStudioAnswerFirstRoundNote(run, undefined)?.flowRun as Record<string, unknown>;

  it("names each refusal's code and step, with Core's sentence where the assembly let it through", () => {
    const said = "Step 7 repeats while step 7 succeeds, and step 7 has no way to say the loop is done.";
    const note = told(repairing([{ code: "flow_draft.repeat_while_never_ends", step: 7, said }, { code: "flow_draft.input_conflict", step: 2 }]));
    expect(String(note.happened)).toMatch(/could not be made into a Flow/u);
    expect(note.issues).toEqual([{ code: "flow_draft.repeat_while_never_ends", step: 7, said }, { code: "flow_draft.input_conflict", step: 2 }]);
    expect(String(note.why)).not.toMatch(/library|loan|renew|card|core\./iu);
  });

  it("says only that they did not fit where nothing was said of why", () => {
    expect(told(repairing())).toEqual({ happened: expect.stringMatching(/could not be made into a Flow/u) });
  });
});

// run-mwc6ut8u-52e3c1b3 (R7): a stuck attempt asks the person what to do, and their answer carries it on.
describe("the note after the person answered a stuck attempt", () => {
  const answered = (personSaid?: string[]) => ({ ...runThatFailed(undefined), ...(personSaid ? { personSaid } : {}) }) as unknown as AutomationStudioAnswerFirstAttemptRun;

  it("tells every later round the person's words, oldest first, marked as theirs", () => {
    const told = automationStudioAnswerFirstRoundNote(answered(["Look under the second tab.", "Use the later dates."]), undefined)?.personSaid as { whose: string; words: string[] };
    expect(told.words).toEqual(["Look under the second tab.", "Use the later dates."]);
    expect(told.whose).toMatch(/person's own words/u);
    expect(told.whose).toMatch(/guidance from the person/u);
    expect(told.whose).not.toMatch(/library|loan|renew|card|core\./iu);
  });

  it("says nothing of it where the person was never asked", () => {
    expect(automationStudioAnswerFirstRoundNote(answered(), {})?.personSaid).toBeUndefined();
    expect(automationStudioAnswerFirstRoundNote(answered([]), {})?.personSaid).toBeUndefined();
  });
});

// t1011's follow-up, taken into t1008: a fresh round dropped the judge's defects and kept only its reason, so the
// model was told the result was refused but not what in it was wrong.
describe("the note on a completion the check refused", () => {
  const refusedWith = (found: object | undefined) => ({
    ...runThatFailed(undefined),
    completion: { state: { refused: { verdict: "no", reason: "Two rows are not the asked kind.", ...(found ? { found } : {}) } } }
  }) as unknown as AutomationStudioAnswerFirstAttemptRun;
  const lastCheck = (run: AutomationStudioAnswerFirstAttemptRun) => automationStudioAnswerFirstRoundNote(run, undefined)?.lastCheck;

  it("carries the check's defects beside its verdict and reason", () => {
    const defects = [{ row: 2, field: "kind", said: "not the asked kind" }];
    expect(lastCheck(refusedWith({ defects }))).toEqual({ verdict: "no", reason: "Two rows are not the asked kind.", defects });
  });

  it("says no defects where the check named none", () => {
    expect(lastCheck(refusedWith({ defects: [] }))).toEqual({ verdict: "no", reason: "Two rows are not the asked kind." });
    expect(lastCheck(refusedWith(undefined))).toEqual({ verdict: "no", reason: "Two rows are not the asked kind." });
  });
});

describe("the notes a round is told", () => {
  const withNotes = (notes: { worked?: string }[]) => ({ ...runThatFailed(undefined), route: { kind: "run", notes } }) as unknown as AutomationStudioAnswerFirstAttemptRun;
  const toldWords = (run: AutomationStudioAnswerFirstAttemptRun) => ((automationStudioAnswerFirstRoundNote(run, undefined)?.notes as { words: { worked?: string }[] }).words);

  it("t1131 finding 16: tells each earlier note whole while they fit the allowance", () => {
    const words = toldWords(withNotes([{ worked: "a".repeat(5_000) }, { worked: "the second note" }]));
    expect(words.map((note) => note.worked?.length)).toEqual([5_000, "the second note".length]);
  });

  it("t1131 finding 16: past the allowance the newest notes stay whole and an older one says its words were left out", () => {
    const words = toldWords(withNotes([{ worked: "older ".repeat(60_000) }, { worked: "the newest note" }]));
    expect(words.at(-1)?.worked).toBe("the newest note");
    expect(words[0]?.worked).toContain("are left out");
    expect(words[0]?.worked?.length).toBeLessThan(400_000);
  });
});

describe("failing step identity in core.attempt_note", () => {
  it("carries stoppedLabel, stoppedActionId, and stoppedTarget alongside stoppedAt for saved flow failures", () => {
    const run = {
      ...runThatFailed({
        position: 4,
        happened: "That step's control was not found.",
        label: "example.press (Next slice)",
        actionId: "example.press",
        target: "Next slice"
      } as unknown as { position: number; happened: string })
    } as unknown as AutomationStudioAnswerFirstAttemptRun;
    run.flowRun = {
      outcome: {
        kind: "ran",
        steps: [
          { position: 1, ran: true, label: "example.read (Items)" },
          { position: 4, ran: "failed", label: "example.press (Next slice)", actionId: "example.press", target: "Next slice" }
        ],
        failing: {
          position: 4,
          happened: "That step's control was not found.",
          label: "example.press (Next slice)",
          actionId: "example.press",
          target: "Next slice"
        }
      }
    } as unknown as AutomationStudioAnswerFirstAttemptRun["flowRun"];
    const note = automationStudioAnswerFirstRoundNote(run, undefined);
    expect(note?.flowRun).toMatchObject({
      stoppedAt: 4,
      stoppedLabel: "example.press (Next slice)",
      stoppedActionId: "example.press",
      stoppedTarget: "Next slice"
    });
  });

  it("carries active resultProcessing declaration summary across round resets without web words", () => {
    const run = {
      ...runThatFailed(undefined),
      result: {
        rows: () => ({ totalRows: 9, columns: [{ id: "name", label: "name" }, { id: "price", label: "price" }] }),
        processingDeclaration: () => ({ version: 1, revision: 5, source: "s".repeat(64), task: { process: { where: [{ field: "div_4_div_1", equals: "Pickup today" }], columns: ["name", "price"] } } }),
        boundProcessing: () => ({ where: [{ field: "div_4_div_1", equals: "Pickup today" }], columns: ["name", "price"] })
      }
    } as unknown as AutomationStudioAnswerFirstAttemptRun;
    const note = automationStudioAnswerFirstRoundNote(run, undefined);
    expect(note?.resultProcessing).toMatchObject({
      revision: 5,
      declaration: { where: [{ field: "div_4_div_1", equals: "Pickup today" }], columns: ["name", "price"] },
      bound: { where: [{ field: "div_4_div_1", equals: "Pickup today" }], columns: ["name", "price"] },
      keptRows: 9
    });
    expect(JSON.stringify(note?.resultProcessing)).not.toMatch(/\b(page|site|browser|click|url)\b/iu);
  });

  it("drops stale rowsKept.handles after feed.clearRowHandles() on round reset", () => {
    const feed = automationStudioAnswerFirstResultFeed({
      instructionText: "List items.",
      readRowsKey: "read.extracted",
      processing: automationStudioAnswerFirstTaskProcessing({ instructionText: "List items.", declared: {}, kept: undefined, legacy: false })!
    });
    feed.expect({ kind: "add", position: 1, intermediate: false });
    feed.called(
      { callId: "r1", toolId: "core.run_node", value: { node: "example.read" } },
      { kind: "llm_evidence_tool_execution", effectApplied: false, evidence: { data: { run: "rows-1" }, read: { extracted: [{ name: "Alpha" }], listKey: "items" } } },
      { rows: [{ name: "Alpha" }], schema: { schemaVersion: "0.1", fields: [{ id: "name", label: "Name", valueType: "string" }] }, datasetId: "d1", invalidCount: 0, truncated: false }
    );
    expect(feed.rowHandles?.()).toEqual(["rows-1"]);
    feed.clearRowHandles?.();
    expect(feed.rowHandles?.()).toEqual([]);
    const run = { ...runThatFailed(undefined), result: feed } as unknown as AutomationStudioAnswerFirstAttemptRun;
    const note = automationStudioAnswerFirstRoundNote(run, undefined);
    expect((note?.rowsKept as { handles?: unknown })?.handles).toBe("none");
  });

  it("retains offlineCheck failing step id, action, and error code across subsequent repair rounds", () => {
    const run = {
      ...runThatFailed(undefined),
      flowRun: undefined,
      offlineFailedDraft: {
        signature: "sig.17",
        failingSummary: "step 17 (example.move) [target://search]: environment.view_not_settled",
        failures: [{ step: 17, actionId: "example.move", target: "target://search", code: "environment.view_not_settled", why: "The step ended somewhere other than expected." }],
        said: "Offline failure at step 17 (example.move): environment.view_not_settled."
      }
    } as unknown as AutomationStudioAnswerFirstAttemptRun;
    const note = automationStudioAnswerFirstRoundNote(run, { round: 2 });
    expect(note?.offlineCheck).toMatchObject({
      said: expect.stringContaining("environment.view_not_settled"),
      failingSteps: [{ step: 17, actionId: "example.move", target: "target://search", code: "environment.view_not_settled" }]
    });
    expect(JSON.stringify(note?.offlineCheck)).not.toMatch(/\b(page|site|browser|click|url)\b/iu);
  });
});
