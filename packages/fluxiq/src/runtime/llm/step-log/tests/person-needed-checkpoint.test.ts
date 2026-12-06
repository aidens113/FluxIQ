import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { automationStudioPersonNeededToolCalls } from "../../../automation-parking/index.ts";
import { automationStudioLlmStepLogTool } from "../index.ts";
import { cleanupStepLogSettingsEnvs, stepLogSettingsEnv } from "./settings-env.ts";

let directory: string;
let settingsEnv: { FLUXIQ_SETTINGS_FILE: string };

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "fluxiq-person-checkpoint-"));
  settingsEnv = stepLogSettingsEnv(directory);
});

afterEach(() => {
  cleanupStepLogSettingsEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("person_needed checkpoint step log finalization", () => {
  it("writes call.json, result.json, meta.json, and index.md before parking while waiting for a person", async () => {
    let signalOpened!: () => void;
    const opened = new Promise<void>((resolve) => {
      signalOpened = resolve;
    });
    let releasePerson!: () => void;
    const personGate = new Promise<void>((resolve) => {
      releasePerson = resolve;
    });

    const parking = automationStudioPersonNeededToolCalls({
      stage: "authoring",
      subject: "attempt",
      newAskId: () => "ask.person.1",
      tools: [{ toolId: "kiosk.look", effect: "observe", description: "Look", inputSchema: { type: "object" }, initialObservation: { input: {} } }],
      clearedResultCode: () => "kiosk.press.done",
      ask: {
        port: {
          open: () => {
            signalOpened();
          },
          awaitAnswer: async (ask) => {
            await personGate;
            return { askId: ask.askId, answeredAt: 1, kind: "choice", value: "person_done", actorId: "person" };
          }
        }
      },
      executeTool: async (call) =>
        call.toolId === "kiosk.look"
          ? { kind: "llm_evidence_tool_execution", evidence: { view: "Cleared state", settled: true }, effectApplied: false }
          : { kind: "llm_evidence_tool_execution", evidence: { view: "Gate check shown", settled: true }, resultCode: "kiosk.press.person_needed", effectApplied: true, personNeeded: true }
    });

    const wrapped = automationStudioLlmStepLogTool(parking.executeTool, settingsEnv);
    const pending = wrapped({ callId: "c.park.1", toolId: "core.run_node", value: { node: "kiosk.press", parameters: { target: "n1" } } });

    await opened;

    const stepDir = path.join(directory, "0001-tool-core.run_node");
    expect(existsSync(path.join(stepDir, "call.json"))).toBe(true);
    expect(existsSync(path.join(stepDir, "result.json"))).toBe(true);
    expect(existsSync(path.join(stepDir, "meta.json"))).toBe(true);
    expect(existsSync(path.join(directory, "index.md"))).toBe(true);

    expect(JSON.parse(readFileSync(path.join(stepDir, "result.json"), "utf8"))).toEqual({ view: "Gate check shown", settled: true });
    expect(JSON.parse(readFileSync(path.join(stepDir, "meta.json"), "utf8"))).toMatchObject({
      step: 1,
      kind: "tool",
      callId: "c.park.1",
      toolId: "core.run_node",
      status: "ok",
      resultCode: "kiosk.press.person_needed",
      effectApplied: true,
      summary: "kiosk.press.person_needed"
    });
    expect(readFileSync(path.join(directory, "index.md"), "utf8")).toContain("| 0001 | tool | core.run_node | kiosk.press.person_needed | - |");

    releasePerson();
    const resolved = await pending;
    expect(resolved).toMatchObject({ evidence: { personCompletedCheck: true, view: "Cleared state" }, resultCode: "kiosk.press.done" });
    expect(JSON.parse(readFileSync(path.join(stepDir, "result.json"), "utf8"))).toMatchObject({ personCompletedCheck: true, view: "Cleared state" });
    expect(JSON.parse(readFileSync(path.join(stepDir, "meta.json"), "utf8"))).toMatchObject({ resultCode: "kiosk.press.done" });
  });
});
