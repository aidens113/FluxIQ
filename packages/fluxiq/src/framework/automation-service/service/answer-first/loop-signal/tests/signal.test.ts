// The attempt answers `end` to both of loop detection's last rungs: a round that looped ends as a
// stall does, and what comes next is the attempt's to decide. What it counts, keeps and tells is
// held here too, from made-up rows and a real attempt record.
import { automationStudioTaskAttemptNoLoopsCaught, parseAutomationStudioTriedRecord } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_SIGNAL_CODES, AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_STEERED_CODE, AUTOMATION_STUDIO_LLM_LOOP_PATTERNS, automationStudioLlmLoopAttemptRecord, type AutomationStudioLlmLoopSignal } from "../../../../../../runtime/llm/repeat-guard/index.ts";
import { automationStudioAnswerFirstAddLoopsCaught, automationStudioAnswerFirstLoopPattern, automationStudioAnswerFirstLoopSignal, automationStudioAnswerFirstToldTried, automationStudioAnswerFirstTriedAsContract } from "../index.ts";

const signal = (kind: AutomationStudioLlmLoopSignal["kind"]): AutomationStudioLlmLoopSignal => ({ kind, approaches: 1, pattern: "cycle", repeats: 2, toolIds: [], unchanged: ["page"] });
const KEY = "a".repeat(24);

describe("the attempt's answer to a loop signal", () => {
  it("ends the round on change_approach and asks nobody", () => {
    let asked = 0;
    expect(automationStudioAnswerFirstLoopSignal({ askPerson: () => { asked += 1; } }).loopSignal(signal("change_approach"))).toBe("end");
    expect(asked).toBe(0);
  });

  it("ends the round on ask_person and hands on what it found, which the steer and the question are built from", () => {
    const found: AutomationStudioLlmLoopSignal[] = [];
    expect(automationStudioAnswerFirstLoopSignal({ askPerson: (given) => { found.push(given); } }).loopSignal(signal("ask_person"))).toBe("end");
    expect(found).toEqual([signal("ask_person")]);
  });
});

describe("what an attempt counts", () => {
  it("sums rounds, and counts same_act under its own slot", () => {
    const total = automationStudioTaskAttemptNoLoopsCaught();
    const rows = [
      { resultCode: AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_STEERED_CODE, resultReason: "same_act" },
      { resultCode: AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_SIGNAL_CODES.change_approach, resultReason: "near_repeat" },
      { resultCode: AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_SIGNAL_CODES.ask_person, resultReason: "cycle" }
    ];
    automationStudioAnswerFirstAddLoopsCaught(total, rows);
    automationStudioAnswerFirstAddLoopsCaught(total, rows);
    expect(total.same_act.steered).toBe(2);
    expect(total.exact_repeat.steered).toBe(0);
    expect(total.near_repeat.changeApproach).toBe(2);
    expect(total.cycle.askPerson).toBe(2);
  });

  it("names every pattern the loop has by one the contract has", () => {
    const none = automationStudioTaskAttemptNoLoopsCaught();
    for (const pattern of AUTOMATION_STUDIO_LLM_LOOP_PATTERNS) expect(none[automationStudioAnswerFirstLoopPattern(pattern)]).toBeDefined();
  });
});

describe("what the attempt row and a fresh round hold of the record", () => {
  it("a record with a caught same_act still parses as the contract's", () => {
    const record = automationStudioLlmLoopAttemptRecord();
    record.tried({ kind: "call", key: KEY, toolId: "core.run_node", outcome: "applied" });
    record.caught(KEY, "same_act");
    record.approachChanged();
    const read = parseAutomationStudioTriedRecord(automationStudioAnswerFirstTriedAsContract(record.data()));
    expect(read.ok).toBe(true);
    expect(read.ok ? read.record.tried[0]?.pattern : undefined).toBe("same_act");
    expect(read.ok ? read.record.approaches : undefined).toBe(1);
  });

  it("a fresh round is told generic words and no digest", () => {
    const record = automationStudioLlmLoopAttemptRecord();
    record.tried({ kind: "call", key: KEY, toolId: "core.run_node", outcome: "failed" });
    record.tried({ kind: "fix", key: "b".repeat(24), toolId: "amend_draft", outcome: "undone", changes: [{ step: 2, change: "drop" }] });
    record.tried({ kind: "call", key: "c".repeat(24), toolId: "core.run_node", outcome: "applied" });
    const told = automationStudioAnswerFirstToldTried(record.data());
    expect(told).toMatchObject({ freshStarts: 0, tried: [{ kind: "call", toolId: "core.run_node", outcome: "failed", times: 1 }, { kind: "fix", toolId: "amend_draft", outcome: "undone", changes: [{ step: 2, change: "drop" }] }] });
    expect(JSON.stringify(told)).not.toContain(KEY);
  });

  it("t1131 finding 16: a fresh round is told every failed way while they fit the model-view allowance, and the newest ones past it, saying so", () => {
    const record = (count: number) => automationStudioLlmLoopAttemptRecord({ version: 1, approaches: 0, tried: Array.from({ length: count }, (_, at) => ({ kind: "call" as const, key: String(at).padStart(24, "0"), toolId: `tool.${at}`, outcome: "failed" as const, times: 1 })) });
    const few = automationStudioAnswerFirstToldTried(record(200).data());
    expect((few.tried as unknown[]).length).toBe(200);
    expect(few.earlierLeftOut).toBeUndefined();
    const many = automationStudioAnswerFirstToldTried(record(5_000).data());
    const shown = many.tried as { toolId: string }[];
    expect(shown.length).toBeGreaterThan(200);
    expect(shown.length).toBeLessThan(5_000);
    expect(shown.at(-1)?.toolId).toBe("tool.4999");
    expect(String(many.earlierLeftOut)).toContain("did not fit the allowance");
  });
});
