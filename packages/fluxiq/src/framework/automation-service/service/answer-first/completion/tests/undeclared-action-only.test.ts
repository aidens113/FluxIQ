import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../../../core/index.ts";
import type { AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";
import { automationStudioAnswerFirstCompletionCheck } from "../index.ts";
import { automationStudioAnswerFirstResultFeed } from "../../result-feed/index.ts";
import { automationStudioAnswerFirstTaskProcessing } from "../../result-processing/index.ts";

const EMPTY_ROWS = { totalRows: 0, truncated: false, columns: [], rows: [] };
const LANDED_ACT: readonly AutomationStudioAttemptAct[] = [{ id: "act-1", what: "Toggle", where: "Settings", classes: ["modify_existing"], state: "landed" }];
const UNLANDED_ACT: readonly AutomationStudioAttemptAct[] = [{ id: "act-1", what: "Toggle", where: "Settings", classes: ["modify_existing"], state: "not_done" }];
const UNCERTAIN_ACT: readonly AutomationStudioAttemptAct[] = [{ id: "act-1", what: "Toggle", where: "Settings", classes: ["modify_existing"], state: "may_have_landed" }];

function makeFeed(options: { requiresDataOutput?: true; initialProcess?: JsonValue } = {}) {
  const instructionText = "Toggle the setting.";
  const processing = automationStudioAnswerFirstTaskProcessing({
    instructionText,
    declared: options.initialProcess === undefined ? {} : { process: options.initialProcess },
    kept: undefined,
    legacy: false
  })!;
  return automationStudioAnswerFirstResultFeed({
    instructionText,
    readRowsKey: "read.extracted",
    processing,
    processingReferenceTimeMs: Date.UTC(2030, 0, 10, 12),
    ...(options.requiresDataOutput ? { requiresDataOutput: true as const } : {})
  });
}

describe("undeclared-outputs action-only completion", () => {
  it("completes without core.set_result_processing when an act landed and the judge confirms, storing task: null", async () => {
    const feed = makeFeed();
    let judged = 0;
    const check = automationStudioAnswerFirstCompletionCheck({
      instructions: "Toggle the setting.",
      rows: async () => feed.rows(),
      acts: () => LANDED_ACT,
      processingReadiness: () => feed.readiness(),
      readsRan: () => false,
      acceptActionOnly: () => { feed.acceptActionOnly(); },
      endView: async () => undefined,
      witnesses: () => ({}),
      purse: { keepBackForJudging: () => undefined },
      say: () => undefined,
      judge: async () => {
        judged += 1;
        return { verdict: "yes", reason: "The setting was toggled.", checkedWhat: "State" };
      }
    });

    expect(feed.processingDeclaration()).toMatchObject({ revision: 1, task: {} });
    expect(feed.readiness()).toMatchObject({ state: "missing-evidence", code: "answer_first.processing_declaration_missing", undeclared: true });

    expect(await check.check({ answer: "Toggled." })).toEqual({ ok: true });
    expect(judged).toBe(1);
    expect(check.state.achieved).toBe(true);
    expect(feed.processingDeclaration()).toMatchObject({ revision: 2, task: null });
    expect(feed.readiness()).toEqual({ state: "not-applicable" });
  });

  it("still requires the judge's own yes even when a caller check passes", async () => {
    const feed = makeFeed();
    let checked = 0;
    let judged = 0;
    const check = automationStudioAnswerFirstCompletionCheck({
      instructions: "Toggle the setting.",
      rows: async () => EMPTY_ROWS,
      acts: () => LANDED_ACT,
      processingReadiness: () => feed.readiness(),
      readsRan: () => false,
      acceptActionOnly: () => { feed.acceptActionOnly(); },
      endView: async () => undefined,
      witnesses: () => ({}),
      confirm: {
        judge: "auto",
        check: async () => {
          checked += 1;
          return true;
        }
      },
      purse: { keepBackForJudging: () => undefined },
      say: () => undefined,
      judge: async () => {
        judged += 1;
        return { verdict: "yes", reason: "Confirmed after check.", checkedWhat: "State" };
      }
    });

    expect(await check.check({ answer: "Toggled." })).toEqual({ ok: true });
    expect(checked).toBe(1);
    expect(judged).toBe(1);
    expect(check.state.confirmedBy).toBe("judge");
    expect(feed.processingDeclaration()).toMatchObject({ revision: 2, task: null });
  });

  it("keeps requiring declaration when reads ran, no act landed, judge is off, or outputs require data", async () => {
    const scenarios = [
      { name: "reads ran", readsRan: true, acts: LANDED_ACT, judgeMode: "auto" as const },
      { name: "zero landed acts (empty)", readsRan: false, acts: [], judgeMode: "auto" as const },
      { name: "zero landed acts (not_done)", readsRan: false, acts: UNLANDED_ACT, judgeMode: "auto" as const },
      { name: "zero landed acts (may_have_landed)", readsRan: false, acts: UNCERTAIN_ACT, judgeMode: "auto" as const },
      { name: "judge off", readsRan: false, acts: LANDED_ACT, judgeMode: "off" as const },
      { name: "requires data output", readsRan: false, acts: LANDED_ACT, judgeMode: "auto" as const, requiresDataOutput: true as const }
    ];

    for (const scenario of scenarios) {
      const feed = makeFeed({ ...(scenario.requiresDataOutput ? { requiresDataOutput: true as const } : {}) });
      let judged = 0;
      const check = automationStudioAnswerFirstCompletionCheck({
        instructions: "Toggle the setting.",
        rows: async () => EMPTY_ROWS,
        acts: () => scenario.acts,
        processingReadiness: () => feed.readiness(),
        readsRan: () => scenario.readsRan,
        acceptActionOnly: () => { feed.acceptActionOnly(); },
        endView: async () => undefined,
        witnesses: () => ({}),
        confirm: { judge: scenario.judgeMode },
        purse: { keepBackForJudging: () => undefined },
        say: () => undefined,
        judge: async () => {
          judged += 1;
          return { verdict: "yes", reason: "Yes", checkedWhat: "State" };
        }
      });

      const result = await check.check({ answer: "Done." });
      expect(result, scenario.name).toMatchObject({ ok: false, issueCodes: ["answer_first.processing_declaration_missing"] });
      expect(judged, scenario.name).toBe(0);
      expect(check.state.achieved, scenario.name).toBe(false);
      expect(feed.processingDeclaration(), scenario.name).toMatchObject({ revision: 1, task: {} });
    }
  });

  it("does not accept or set task: null when the confirming judge says no", async () => {
    const feed = makeFeed();
    const check = automationStudioAnswerFirstCompletionCheck({
      instructions: "Toggle the setting.",
      rows: async () => EMPTY_ROWS,
      acts: () => LANDED_ACT,
      processingReadiness: () => feed.readiness(),
      readsRan: () => false,
      acceptActionOnly: () => { feed.acceptActionOnly(); },
      endView: async () => undefined,
      witnesses: () => ({}),
      purse: { keepBackForJudging: () => undefined },
      say: () => undefined,
      judge: async () => ({ verdict: "no", reason: "Toggle stayed off.", checkedWhat: "State" })
    });

    expect(await check.check({ answer: "Toggled." })).toMatchObject({ ok: false, issueCodes: ["answer_first.judged_no"] });
    expect(check.state.achieved).toBe(false);
    expect(feed.processingDeclaration()).toMatchObject({ revision: 1, task: {} });
  });
});
