// `core.run_offline` as the attempt answers it: a recording a newer one of the same place makes
// out of date is deleted and the reason kept beside the Flow; anything else is refused in Core's
// words, never sent to the domain. The tool is offered only where the engine is on and the domain
// gives it a way to read recordings, whatever the client.
import { afterEach, describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import { automationStudioGatewayTraceClosedCopy } from "../../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID, type AutomationStudioLlmEvidenceTool } from "../../../../../../runtime/llm/index.ts";
import { AutomationStudioFlowRecordingTraces, AutomationStudioMemoryFlowRecordings, type AutomationStudioAnswerFirstOfflineInput, type AutomationStudioFlowRecording } from "../../../flow-recordings/index.ts";
import { automationStudioAnswerFirstOfflineToolCall, automationStudioAnswerFirstOfflineTools } from "../index.ts";
import { EXAMPLE_DOMAIN, twoRecordings } from "./offline-fixture.ts";

let fixture: Awaited<ReturnType<typeof twoRecordings>> | undefined;

afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});

const PROJECT = "project.offline-tool";
const FLOW = "flow.offline-tool";

/** What of an attempt's run the tool reads: its Flow, its offline input, its draft and its trail. */
function runOf(offline: AutomationStudioAnswerFirstOfflineInput | undefined) {
  const trail: unknown[] = [];
  const run = { input: { projectId: PROJECT, flowId: FLOW, offline }, steps: [], trail, completion: { state: { achieved: false } } };
  return { run: run as unknown as Parameters<typeof automationStudioAnswerFirstOfflineToolCall>[0], trail };
}

const call = (value: JsonObject) => ({ callId: "offline.1", toolId: AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID, value });

/** The two fixture recordings saved with the Flow, each tied to its real trace, and `offline` over them. */
async function savedRecordings() {
  fixture = await twoRecordings();
  const stores = new AutomationStudioMemoryFlowRecordings();
  // Tied as an attempt's recording is: its trace read where it is, or copied closed where it is asked for.
  const tied = (recording: AutomationStudioFlowRecording) => AutomationStudioFlowRecordingTraces.attach(recording, async (options) => {
    const source = await fixture!.sourceOf(recording);
    if ("why" in source) throw new Error(source.why);
    if (options?.into === undefined && options?.asTraceId === undefined) return source;
    const asTraceId = options.asTraceId ?? source.traceId;
    return { store: await automationStudioGatewayTraceClosedCopy({ ...source, asTraceId, now: Date.now, ...(options.into === undefined ? {} : { into: options.into }) }), traceId: asTraceId };
  });
  await stores.save(PROJECT, FLOW, tied(fixture.recordings.ready));
  await stores.save(PROJECT, FLOW, tied(fixture.recordings.late));
  const offline: AutomationStudioAnswerFirstOfflineInput = {
    settings: { recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } },
    recordings: stores, currentRecording: () => undefined, traceStateDomain: EXAMPLE_DOMAIN
  };
  return { stores, offline };
}

describe("core.run_offline", () => {
  it("deletes a recording a newer one of the same place replaces, and keeps why beside the Flow", async () => {
    const { stores, offline } = await savedRecordings();
    const { run, trail } = runOf(offline);
    const answer = await automationStudioAnswerFirstOfflineToolCall(run, call({ replace: { old: "recording.ready", new: "recording.late", why: "The list now loads late." } }));
    expect(answer.evidence).toMatchObject({ ok: true, replaced: { old: "recording.ready", new: "recording.late" } });
    expect((await stores.list(PROJECT, FLOW)).map((each) => each.recordingId)).toEqual(["recording.late"]);
    expect(await stores.notes(PROJECT, FLOW)).toEqual([expect.objectContaining({ recordingId: "recording.ready", replacedBy: "recording.late", reason: "The list now loads late." })]);
    // Its state is the draft and its recordings: replacing one changed it.
    expect(answer.stateDigests?.before).not.toBe(answer.stateDigests?.after);
    expect(trail).toHaveLength(1);
  });

  it("refuses a replacement by an older recording, one of another place, or one it does not know, and deletes nothing", async () => {
    const { stores, offline } = await savedRecordings();
    const { run } = runOf(offline);
    const older = await automationStudioAnswerFirstOfflineToolCall(run, call({ replace: { old: "recording.late", new: "recording.ready", why: "x" } }));
    expect(older.evidence).toMatchObject({ ok: false, code: "offline_engine.not_newer" });
    const unknown = await automationStudioAnswerFirstOfflineToolCall(run, call({ replace: { old: "recording.none", new: "recording.late", why: "x" } }));
    expect(unknown.evidence).toMatchObject({ ok: false, code: "offline_engine.unknown_recording" });
    const elsewhere = { ...offline, currentRecording: () => ({ recordingId: "recording.now", attemptId: "attempt.now", at: 9, route: "explore" as const, place: "another list", way: "part" as const, operations: [] }) };
    const other = await automationStudioAnswerFirstOfflineToolCall(runOf(elsewhere).run, call({ replace: { old: "recording.late", new: "recording.now", why: "x" } }));
    expect(other.evidence).toMatchObject({ ok: false, code: "offline_engine.other_place" });
    expect((await stores.list(PROJECT, FLOW)).map((each) => each.recordingId)).toEqual(["recording.ready", "recording.late"]);
  });

  it("refuses a range that names no steps, and answers plainly when the engine is off or there is none", async () => {
    const { offline } = await savedRecordings();
    expect((await automationStudioAnswerFirstOfflineToolCall(runOf(offline).run, call({ from: 3, to: 2 }))).evidence).toMatchObject({ ok: false, code: "offline_engine.invalid_range" });
    expect((await automationStudioAnswerFirstOfflineToolCall(runOf(offline).run, call({ from: 0 }))).evidence).toMatchObject({ ok: false, code: "offline_engine.invalid_range" });
    const off = { ...offline, settings: { ...offline.settings, offlineEngine: { value: false, setBy: "client" as const } } };
    expect((await automationStudioAnswerFirstOfflineToolCall(runOf(off).run, call({}))).evidence).toEqual({ ok: false, code: "offline_engine.off", said: "The offline engine is turned off (set by client)." });
    expect((await automationStudioAnswerFirstOfflineToolCall(runOf(undefined).run, call({}))).evidence).toMatchObject({ ok: false, code: "offline_engine.unavailable" });
  });

  it("is offered where the engine is on and the domain can read recordings, and only once", () => {
    const tools: AutomationStudioLlmEvidenceTool[] = [{ toolId: "domain.look", description: "Look.", inputSchema: { type: "object" }, effect: "observe" }];
    const on: AutomationStudioAnswerFirstOfflineInput = { settings: { recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } }, recordings: new AutomationStudioMemoryFlowRecordings(), currentRecording: () => undefined, traceStateDomain: EXAMPLE_DOMAIN };
    const offered = automationStudioAnswerFirstOfflineTools(tools, on);
    expect(offered.map((tool) => tool.toolId)).toEqual(["domain.look", AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID]);
    expect(offered[1]!.effect).toBe("observe");
    // Generic words: none of a page, a site or a web.
    expect(offered[1]!.description).not.toMatch(/\b(page|site|web|browser|click|url)\b/iu);
    expect(automationStudioAnswerFirstOfflineTools(offered, on)).toHaveLength(2);
    expect(automationStudioAnswerFirstOfflineTools(tools, { ...on, traceStateDomain: undefined })).toHaveLength(1);
    expect(automationStudioAnswerFirstOfflineTools(tools, { ...on, settings: { ...on.settings, offlineEngine: { value: false, setBy: "run" } } })).toHaveLength(1);
    expect(automationStudioAnswerFirstOfflineTools(tools, undefined)).toHaveLength(1);
  });

  it("clears offlineFailedDraft after replacing a stale recording or passing full-draft core.run_offline", async () => {
    const { offline } = await savedRecordings();
    const { run } = runOf(offline);
    run.offlineFailedDraft = { signature: "sig.failing", failingSummary: "step 4 (example.press)" };
    const replaced = await automationStudioAnswerFirstOfflineToolCall(run, call({ replace: { old: "recording.ready", new: "recording.late", why: "Stale." } }));
    expect(replaced.evidence).toMatchObject({ ok: true });
    expect(run.offlineFailedDraft).toBeUndefined();
  });
});
