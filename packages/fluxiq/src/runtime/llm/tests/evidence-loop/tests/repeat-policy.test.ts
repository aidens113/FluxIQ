// End-to-end evidence-loop checks for repeatPolicy modes, repeatable actions,
// permission-refusal invariants, and purse/budget caps.
import { describe, expect, it } from "vitest";
import {
  AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_REFUSED_CODE,
  AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_STEERED_CODE
} from "../../../repeat-guard/index.ts";
import {
  runAutomationStudioLlmEvidenceLoop,
  type AutomationStudioLlmEvidenceTool,
  type AutomationStudioLlmEvidenceLoopInput
} from "../../../evidence-loop.ts";

const runNodeTool: AutomationStudioLlmEvidenceTool = {
  toolId: "core.run_node",
  description: "Run an environment action.",
  perCallEffect: true,
  inputSchema: { type: "object", properties: { node: { type: "string" }, parameters: { type: "object" } }, required: ["node"] }
};

describe("evidence-loop repeat policy and repeatable actions", () => {
  it("in off mode, disables repeat steering/refusals/signals while keeping permission refusals and budget caps strictly active", async () => {
    const executed: string[] = [];
    const signals: unknown[] = [];
    let turn = 0;
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [runNodeTool],
      repeatPolicy: { mode: "off" },
      loopSignal: (signal) => {
        signals.push(signal);
        return "end";
      },
      budget: { maxTotalTokens: 400 },
      decide: async () => {
        turn += 1;
        // First 5 turns repeat an unchanged failing call: off mode must let them all run without repeat refusal or steering.
        if (turn <= 5) {
          return {
            kind: "tool_call",
            callId: `fail.${turn}`,
            toolId: "core.run_node",
            input: { node: "kiosk.tap", parameters: { target: "n1" } },
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
          };
        }
        // Turns 6..8 call a permission-refused action: turn 6 runs and gets permission_required, turns 7..8 MUST block unrun.
        if (turn <= 8) {
          return {
            kind: "tool_call",
            callId: `perm.${turn}`,
            toolId: "core.run_node",
            input: { node: "kiosk.delete", parameters: { target: "n2" } },
            usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 }
          };
        }
        // Subsequent turns spend tokens until the budget cap ends the loop.
        return {
          kind: "tool_call",
          callId: `spend.${turn}`,
          toolId: "core.run_node",
          input: { node: "kiosk.tap", parameters: { target: "n1" } },
          usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 }
        };
      },
      executeTool: async ({ value }) => {
        const node = String(value.node);
        executed.push(node);
        if (node === "kiosk.delete") {
          return {
            kind: "llm_evidence_tool_execution",
            evidence: { ok: false, code: "kiosk.permission_required" },
            effectApplied: false,
            resultCode: "kiosk.permission_required",
            stateDigests: { before: "v1", after: "v1" }
          };
        }
        return {
          kind: "llm_evidence_tool_execution",
          evidence: { ok: false, code: "kiosk.tap.failed" },
          effectApplied: false,
          resultCode: "kiosk.tap.failed",
          stateDigests: { before: "v1", after: "v1" }
        };
      }
    });

    // Budget cap ended the loop strictly.
    expect(result).toMatchObject({ ok: false, code: "llm_evidence_loop.iteration_limit" });
    // No loop signals or steering occurred in off mode.
    expect(signals).toHaveLength(0);
    expect(result.trace.some((row) => row.resultCode === AUTOMATION_STUDIO_LLM_EVIDENCE_LOOP_STEERED_CODE)).toBe(false);
    // Permission-refused action executed only ONCE; subsequent attempts were refused unrun.
    expect(executed.filter((node) => node === "kiosk.delete")).toHaveLength(1);
    const repeatRefusals = result.trace.filter((row) => row.resultCode === AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_REFUSED_CODE);
    expect(repeatRefusals).toHaveLength(2);
    // All 5 initial failing kiosk.tap calls executed without repeat refusal.
    expect(executed.filter((node) => node === "kiosk.tap").length).toBeGreaterThanOrEqual(5);
  });

  it("allows repeatable actions to run repeatedly on an unchanged view without blocking or steering, while blocking explicit failures", async () => {
    const executed: string[] = [];
    const signals: unknown[] = [];
    let turn = 0;
    const input: AutomationStudioLlmEvidenceLoopInput = {
      tools: [runNodeTool],
      dryRun: false,
      isRepeatableAction: (toolId, value) => toolId === "core.run_node" && value.node === "kiosk.nudge",
      loopSignal: (signal) => {
        signals.push(signal);
        return "end";
      },
      decide: async () => {
        turn += 1;
        if (turn <= 5) {
          return { kind: "tool_call", callId: `nudge.${turn}`, toolId: "core.run_node", input: { node: "kiosk.nudge", parameters: { target: "n1" } } };
        }
        if (turn <= 7) {
          return { kind: "tool_call", callId: `fail.${turn}`, toolId: "core.run_node", input: { node: "kiosk.nudge", parameters: { target: "n-bad" } } };
        }
        return { kind: "complete", result: { done: true } };
      },
      executeTool: async ({ value }) => {
        const target = String((value.parameters as { target?: unknown } | undefined)?.target);
        executed.push(target);
        if (target === "n-bad") {
          return {
            kind: "llm_evidence_tool_execution",
            evidence: { ok: false, code: "kiosk.nudge.rejected" },
            effectApplied: false,
            resultCode: "kiosk.nudge.rejected",
            stateDigests: { before: "v1", after: "v1" },
            draft: { actionId: "kiosk.nudge", input: value, effect: "mutate", proposes: false }
          };
        }
        return {
          kind: "llm_evidence_tool_execution",
          evidence: { view: "unchanged" },
          effectApplied: true,
          resultCode: "kiosk.nudge.done",
          stateDigests: { before: "v1", after: "v1" },
          draft: { actionId: "kiosk.nudge", input: value, effect: "mutate", proposes: true }
        };
      }
    };

    const result = await runAutomationStudioLlmEvidenceLoop(input);
    expect(result.ok).toBe(true);
    expect(signals).toHaveLength(0);
    // All 5 succeeding repeatable calls ran cleanly on unchanged view v1.
    expect(executed.filter((target) => target === "n1")).toHaveLength(5);
    // The failing repeatable call executed once and the immediate repeat was blocked by repeat guard.
    expect(executed.filter((target) => target === "n-bad")).toHaveLength(1);
    expect(result.trace.some((row) => row.resultCode === AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_REFUSED_CODE)).toBe(true);
  });

  it("does not exempt lasting actions under allowSameViewActionRepeat / relaxed when consequences come from host draft/ranWith rather than decision input", async () => {
    for (const decisionConsequences of [undefined, []] as const) {
      let ran = 0;
      let turn = 0;
      const result = await runAutomationStudioLlmEvidenceLoop({
        tools: [runNodeTool],
        dryRun: false,
        repeatPolicy: { mode: "relaxed", exactRepeatLimit: 1, allowSameViewActionRepeat: true },
        decide: async () => {
          turn += 1;
          if (turn <= 2) {
            return {
              kind: "tool_call",
              callId: `pay.${turn}`,
              toolId: "core.run_node",
              input: {
                node: "kiosk.pay",
                parameters: { target: "n1" },
                ...(decisionConsequences === undefined ? {} : { consequences: decisionConsequences })
              }
            };
          }
          return { kind: "complete", result: { done: true } };
        },
        executeTool: async ({ value }) => {
          ran += 1;
          return {
            kind: "llm_evidence_tool_execution",
            evidence: { view: "unchanged" },
            effectApplied: true,
            resultCode: "kiosk.pay.done",
            stateDigests: { before: "v1", after: "v1" },
            draft: {
              actionId: "kiosk.pay",
              input: value,
              ranWith: { node: "kiosk.pay", parameters: { target: "n1" }, consequences: ["pay_or_move_money"] },
              effect: "mutate",
              proposes: true
            }
          };
        }
      });
      expect(result.ok).toBe(true);
      expect(ran).toBe(1);
      expect(result.trace.some((row) => row.resultCode === AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_REFUSED_CODE)).toBe(true);
    }
  });

  it("allows repeatable observe/data actions to repeat without same_answer blocking or searching notes, and suppresses noProgress redirect when noProgressWindow is 0", async () => {
    let executed = 0;
    let turn = 0;
    const seenEvidenceToolIds: string[] = [];
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [runNodeTool],
      dryRun: false,
      repeatPolicy: { mode: "strict", noProgressWindow: 0 },
      isRepeatableAction: (toolId, value) => toolId === "core.run_node" && value.node === "kiosk.poll_status",
      decide: async ({ evidence }) => {
        for (const entry of evidence) seenEvidenceToolIds.push(entry.toolId);
        turn += 1;
        if (turn <= 7) {
          return { kind: "tool_call", callId: `poll.${turn}`, toolId: "core.run_node", input: { node: "kiosk.poll_status", parameters: {} } };
        }
        return { kind: "complete", result: { done: true } };
      },
      executeTool: async ({ value }) => {
        executed += 1;
        return {
          kind: "llm_evidence_tool_execution",
          evidence: { view: "unchanged", data: { state: "pending" } },
          effectApplied: false,
          resultCode: "kiosk.poll_status.done",
          stateDigests: { before: "v1", after: "v1" },
          draft: { actionId: "kiosk.poll_status", input: value, effect: "observe", proposes: false }
        };
      }
    });
    expect(result.ok).toBe(true);
    expect(executed).toBe(7);
    expect(result.trace.some((row) => row.resultCode === AUTOMATION_STUDIO_LLM_EVIDENCE_REPEAT_REFUSED_CODE)).toBe(false);
    expect(seenEvidenceToolIds).not.toContain("core.no_progress");
    expect(seenEvidenceToolIds).not.toContain("core.search_check");
  });
});
