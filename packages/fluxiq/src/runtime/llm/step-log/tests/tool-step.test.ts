// The step log's tool steps: the call as the model made it, exactly the
// evidence the loop hands the model back, the page view it carries, and a
// test folder for a Flow test's replays.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { automationStudioLlmEvidenceLoopProgressTrace } from "../../evidence-progress/index.ts";
import { automationStudioLlmStepLogScope, automationStudioLlmStepLogTool } from "../index.ts";
import { cleanupStepLogSettingsEnvs, stepLogSettingsEnv } from "./settings-env.ts";

const PAGE = "page https://shop.example/cart\n[b1] button \"Checkout\"\n[t2] text \"Kettle 42.99\"";

let directory: string;
let settingsEnv: { FLUXIQ_SETTINGS_FILE: string };

// A domain's reading, as Core receives one: Core only writes what it answers.
const pageText = (evidence: unknown): string | undefined => JSON.stringify(evidence).includes("Kettle 42.99") ? PAGE : undefined;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "fluxiq-tool-step-"));
  settingsEnv = stepLogSettingsEnv(directory);
});

afterEach(() => {
  cleanupStepLogSettingsEnvs();
  rmSync(directory, { recursive: true, force: true });
});

const env = () => settingsEnv;

function execution(evidence: unknown) {
  return { kind: "llm_evidence_tool_execution" as const, evidence, effectApplied: true, resultCode: "web.action.succeeded", resultReason: "clicked" };
}

describe("a tool step", () => {
  it("writes the call, exactly the evidence the model is given back, the page view, and its meta", async () => {
    const evidence = { ok: true, value: { page: { schemaVersion: "web-llm-page.v3", page: PAGE } } };
    const run = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string; value: unknown }) => execution(evidence), env(), pageText);

    await expect(run({ callId: "c3", toolId: "core:run_node", value: { nodeId: "web.click", target: "b1" } })).resolves.toMatchObject({ resultCode: "web.action.succeeded" });

    const step = path.join(directory, "0001-tool-core_run_node");
    expect(readdirSync(step).sort()).toEqual(["call.json", "meta.json", "page.txt", "result.json"]);
    expect(json(path.join(step, "call.json"))).toEqual({ callId: "c3", toolId: "core:run_node", input: { nodeId: "web.click", target: "b1" } });
    expect(json(path.join(step, "result.json"))).toEqual(evidence);
    expect(readFileSync(path.join(step, "page.txt"), "utf8")).toBe(PAGE);
    expect(json(path.join(step, "meta.json"))).toMatchObject({
      step: 1, kind: "tool", callId: "c3", toolId: "core:run_node", round: null, phase: "explore",
      resultCode: "web.action.succeeded", resultReason: "clicked", effectApplied: true, status: "ok"
    });
    expect(readFileSync(path.join(directory, "index.md"), "utf8")).toContain("| 0001 | tool | core:run_node | web.action.succeeded | - |");
  });

  it("writes no page.txt when no registered domain reads a page out of the evidence", async () => {
    const carriesPage = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }) => execution({ ok: true, page: PAGE }), env());
    const carriesNone = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }) => execution({ ok: true }), env());
    await carriesNone({ callId: "c1", toolId: "web.look" });
      await carriesPage({ callId: "c2", toolId: "web.look" });
    expect(readdirSync(path.join(directory, "0001-tool-web.look")).sort()).toEqual(["call.json", "meta.json", "result.json"]);
    expect(readdirSync(path.join(directory, "0002-tool-web.look")).sort()).toEqual(["call.json", "meta.json", "result.json"]);
    expect(json(path.join(directory, "0002-tool-web.look", "result.json"))).toEqual({ ok: true, page: PAGE });
  });

  it("names a replay inside a test scope, or under a dry run's call id, a test step", async () => {
    const run = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }) => execution({ ok: true }), env());

    await automationStudioLlmStepLogScope.run({ round: 2, phase: "test" }, () => run({ callId: "replay.1", toolId: "web.look" }), env());
    await automationStudioLlmStepLogScope.run({ round: 1, phase: "explore" }, () => run({ callId: "dryrun.3.2", toolId: "web.look" }), env());

    expect(readdirSync(directory).sort()).toEqual(["0001-test-web.look", "0002-test-web.look", "index.md"]);
    expect(json(path.join(directory, "0001-test-web.look", "meta.json"))).toMatchObject({ kind: "test", round: 2, phase: "test" });
    expect(json(path.join(directory, "0002-test-web.look", "meta.json"))).toMatchObject({ kind: "test", round: 1, phase: "explore" });
  });

  it("writes a raw answer as it came, and a throw as its name and code, rethrowing it", async () => {
    const raw = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }) => ({ ok: false, code: "web.target_missing" }), env());
    await raw({ callId: "c1", toolId: "web.look" });
    const failing = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }): Promise<unknown> => {
      throw Object.assign(new Error("Kettle 42.99 was not found"), { code: "web.page_closed" });
    }, env());
    await expect(failing({ callId: "c2", toolId: "web.look" })).rejects.toThrow("Kettle 42.99 was not found");

    expect(json(path.join(directory, "0001-tool-web.look", "result.json"))).toEqual({ ok: false, code: "web.target_missing" });
    expect(json(path.join(directory, "0001-tool-web.look", "meta.json"))).toMatchObject({ resultCode: null, summary: "refused" });
    expect(json(path.join(directory, "0002-tool-web.look", "result.json"))).toEqual({ error: { name: "Error", code: "web.page_closed" } });
    expect(json(path.join(directory, "0002-tool-web.look", "meta.json"))).toMatchObject({ status: "threw", summary: "threw web.page_closed" });
    expect(readFileSync(path.join(directory, "0002-tool-web.look", "result.json"), "utf8")).not.toContain("Kettle");
  });

  // S5 (`run-mvgw3ve5-294881b5`, 0196): the build's work deadline, a DOMException TimeoutError with no string code,
  // was logged `threw non_error` and `tool_failed`, though the loop ended cancelled.
  it("names a codeless throw by its name, and writes an abort or a deadline as the loop cancelled", async () => {
    const throwing = (error: unknown) => automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }): Promise<unknown> => {
      throw error;
    }, env());
    await expect(throwing(new DOMException("The work reached its time limit.", "TimeoutError"))({ callId: "c1", toolId: "core.run_node" })).rejects.toThrow("time limit");
    await expect(throwing(new DOMException("stopped", "AbortError"))({ callId: "c2", toolId: "core.run_node" })).rejects.toThrow("stopped");
    await expect(throwing(new TypeError("broken"))({ callId: "c3", toolId: "core.run_node" })).rejects.toThrow("broken");
    await expect(throwing("a thrown string")({ callId: "c4", toolId: "core.run_node" })).rejects.toBe("a thrown string");

    expect(json(path.join(directory, "0001-tool-core.run_node", "result.json"))).toEqual({ error: { name: "TimeoutError", code: null } });
    expect(json(path.join(directory, "0001-tool-core.run_node", "meta.json"))).toMatchObject({ status: "threw", summary: "threw TimeoutError", loopVerdict: "llm_evidence_loop.cancelled" });
    expect(json(path.join(directory, "0002-tool-core.run_node", "meta.json"))).toMatchObject({ summary: "threw AbortError", loopVerdict: "llm_evidence_loop.cancelled" });
    expect(json(path.join(directory, "0003-tool-core.run_node", "meta.json"))).toMatchObject({ summary: "threw TypeError", loopVerdict: "llm_evidence_loop.tool_failed" });
    expect(json(path.join(directory, "0004-tool-core.run_node", "meta.json"))).toMatchObject({ summary: "threw non_error", loopVerdict: "llm_evidence_loop.tool_failed" });
    expect(readFileSync(path.join(directory, "index.md"), "utf8")).toContain("| 0001 | tool | core.run_node | threw TimeoutError | - |");
  });

  it("is the same function, writing nothing, when the directory is unset or relative", async () => {
    const tool = async (_request: { callId: string; toolId: string }) => execution({ ok: true });
    expect(automationStudioLlmStepLogTool(tool, {})).toBe(tool);
    expect(automationStudioLlmStepLogTool(tool, stepLogSettingsEnv("steps"))).toBe(tool);
    await automationStudioLlmStepLogTool(tool, {})({ callId: "c1", toolId: "web.look" });
    expect(readdirSync(directory)).toEqual([]);
  });

  // Run 38 (`run-muqilf9s-c3211328`): twelve reads were logged `web.inspect.succeeded`,
  // and what the loop recorded instead -- `evidence_not_json`, a call that failed with no
  // evidence -- was visible only in the next request. The step says what Core made of it.
  it("records whether Core read the value or refused it, and under which check", async () => {
    const rows = [{ name: "Amara Osei", mutual: "23 mutual friends" }, { name: "Tom Becker", mutual: "1 mutual friend" }];
    const answers: unknown[] = [
      { ...execution({ ok: true }), unexpected: true },
      { ...execution({ ok: true, read: { extracted: rows, firstRows: rows.slice(0, 1) } }), resultCode: "web.inspect.succeeded" }
    ];
    const run = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }) => answers.shift(), env());
    await run({ callId: "c1", toolId: "web.look" });
    await run({ callId: "c2", toolId: "web.read" });
    const failing = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }): Promise<unknown> => { throw Object.assign(new Error("closed"), { code: "web.page_closed" }); }, env());
    await expect(failing({ callId: "c3", toolId: "web.look" })).rejects.toThrow("closed");

    expect(json(path.join(directory, "0001-tool-web.look", "meta.json"))).toMatchObject({
      resultCode: "web.action.succeeded", loopVerdict: "llm_evidence_loop.tool_result_invalid.unknown_key", summary: "web.action.succeeded, unread: unknown_key"
    });
    expect(json(path.join(directory, "0002-tool-web.read", "meta.json"))).toMatchObject({ resultCode: "web.inspect.succeeded", loopVerdict: "read", summary: "web.inspect.succeeded" });
    expect(json(path.join(directory, "0003-tool-web.look", "meta.json"))).toMatchObject({ status: "threw", loopVerdict: "llm_evidence_loop.tool_failed" });
    expect(readFileSync(path.join(directory, "index.md"), "utf8")).toContain("| 0001 | tool | web.look | web.action.succeeded, unread: unknown_key | - |");
  });

  // t252 D6: a repeated step's replay carries its row under `item`, and a replayed read answers
  // with its rows under `outputs`. Both are page data, written by field names only.
  it("writes a replay's row and a result's output values as their field names, never their values", async () => {
    const rows = [{ title: "Oak desk", price: "129.00" }, { title: "Ash chair", sku: "A-77" }];
    const run = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string; value: unknown }) => ({ ...execution({ ok: true }), outputs: { records: rows, total: 2 } }), env());
    await run({ callId: "dryrun.1.3", toolId: "core:replay_node", value: { node: "node.read_detail", parameters: { mode: "full" }, item: rows[0] } });
    await run({ callId: "dryrun.1.4", toolId: "core:replay_node", value: { node: "node.save", item: "Oak desk" } });

    const first = path.join(directory, "0001-test-core_replay_node");
    expect(json(path.join(first, "call.json"))).toEqual({
      callId: "dryrun.1.3", toolId: "core:replay_node", input: { node: "node.read_detail", parameters: { mode: "full" }, item: { fields: ["title", "price"] } }
    });
    expect(json(path.join(first, "meta.json"))).toMatchObject({ outputs: { records: { fields: ["title", "price", "sku"] }, total: { fields: [] } } });
    expect(json(path.join(directory, "0002-test-core_replay_node", "call.json"))).toMatchObject({ input: { item: { fields: [] } } });
    for (const step of [first, path.join(directory, "0002-test-core_replay_node")]) {
      for (const file of ["call.json", "meta.json", "result.json"]) {
        const text = readFileSync(path.join(step, file), "utf8");
        for (const value of ["Oak desk", "129.00", "Ash chair", "A-77"]) expect(text).not.toContain(value);
      }
    }
  });

  // Live run `run-musp474o-e0ed7432`: a repeated Confirm's passes said nothing of which row each
  // was on, and two of its three tests were never judged, so no record named them. A pass scope
  // writes the pass, the pass count and its row's screened label into `meta.json`.
  it("writes a pass's number, count and row label into meta.json, and none of them outside a pass", async () => {
    const run = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string }) => execution({ ok: true }), env());
    await automationStudioLlmStepLogScope.pass({ pass: 1, of: 2, row: "Amara Osei" }, () => run({ callId: "dryrun.1.2.pass.1", toolId: "core.run_node" }), env());
    await automationStudioLlmStepLogScope.pass({ pass: 2, of: 2 }, () => run({ callId: "dryrun.1.2.pass.2", toolId: "core.run_node" }), env());
    await run({ callId: "dryrun.1.3", toolId: "core.run_node" });

    expect(json(path.join(directory, "0001-test-core.run_node", "meta.json"))).toMatchObject({ pass: 1, of: 2, row: "Amara Osei" });
    const second = json(path.join(directory, "0002-test-core.run_node", "meta.json"));
    expect(second).toMatchObject({ pass: 2, of: 2 });
    expect(second).not.toHaveProperty("row");
    for (const key of ["pass", "of", "row"]) expect(json(path.join(directory, "0003-test-core.run_node", "meta.json"))).not.toHaveProperty(key);
    expect(automationStudioLlmStepLogScope.current()).toBeUndefined();
  });

  it("writes a call without a row, and a result without output values, as before", async () => {
    const run = automationStudioLlmStepLogTool(async (_request: { callId: string; toolId: string; value: unknown }) => execution({ ok: true }), env());
    await run({ callId: "c1", toolId: "web.look", value: { nodeId: "web.look" } });
    expect(json(path.join(directory, "0001-tool-web.look", "call.json"))).toEqual({ callId: "c1", toolId: "web.look", input: { nodeId: "web.look" } });
    expect(json(path.join(directory, "0001-tool-web.look", "meta.json"))).not.toHaveProperty("outputs");
  });

  it("is turned on in the evidence loop's wrapper by the step log alone", async () => {
    const input = {
      decide: async (_request: { iteration: number }) => ({ kind: "complete" }),
      executeTool: async (_request: { callId: string; toolId: string; value: unknown }) => execution({ ok: true, page: PAGE })
    };
    const wrapped = automationStudioLlmEvidenceLoopProgressTrace({ ...input, stepLogPageText: pageText }, env(), () => undefined);
    expect(wrapped).not.toBe(input);
    await wrapped.executeTool({ callId: "initial.web.look", toolId: "web.look", value: {} });
    expect(readFileSync(path.join(directory, "0001-tool-web.look", "page.txt"), "utf8")).toBe(PAGE);
  });

  it("keeps two runs' readers apart in one process", async () => {
    const one = mkdtempSync(path.join(tmpdir(), "fluxiq-tool-step-one-"));
    try {
      const evidence = { ok: true, page: "shared evidence" };
      const make = (dir: string, reader: (evidence: unknown) => string | undefined) => automationStudioLlmEvidenceLoopProgressTrace({
        decide: async (_request: { iteration: number }) => ({ kind: "complete" }),
        executeTool: async (_request: { callId: string; toolId: string }) => execution(evidence),
        stepLogPageText: reader
      }, stepLogSettingsEnv(dir), () => undefined);
      const first = make(directory, () => "reading of run A");
      const second = make(one, () => "reading of run B");
      await Promise.all([first.executeTool({ callId: "c1", toolId: "web.look" }), second.executeTool({ callId: "c1", toolId: "web.look" })]);
      expect(readFileSync(path.join(directory, "0001-tool-web.look", "page.txt"), "utf8")).toBe("reading of run A");
      expect(readFileSync(path.join(one, "0001-tool-web.look", "page.txt"), "utf8")).toBe("reading of run B");
    } finally {
      rmSync(one, { recursive: true, force: true });
    }
  });
});

function json(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}
