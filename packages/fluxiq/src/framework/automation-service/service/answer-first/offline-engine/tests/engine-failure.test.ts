// @fluxiq-test-group real-sql
// Through the real service: a Flow whose recordings exist but cannot be read fails its run with the
// cause, under its own code, and only once the attempt's answer is stored, so nothing it found is lost: not its
// result, and not its recording, which the next engine run needs. The chat says why. A lending library is none of the
// Lab's realistic scenarios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioActivityHub } from "../../../../../../runtime/activity/index.ts";
import { automationStudioFlowRecordingsOf } from "../../../flow-recordings/index.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../index.ts";
import { kioskAction, kioskComplete, kioskLane, kioskSpec, shownId } from "../../../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../../../tests/kiosk-ticket-screens.ts";
import { complete, READ_LOANS, runNode, scriptedAttempt } from "../../tests/fake-library.ts";

vi.setConfig({ testTimeout: 120_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("an engine that cannot run on the Flow's recordings", () => {
  it("fails the run with the cause, after the attempt's answer is stored", async () => {
    let ids: { projectId: string; flowId: string } | undefined;
    let service: object | undefined;
    const said: string[] = [];
    const stop = automationStudioActivityHub.subscribe((event) => {
      if (event.detail?.kind === "offline") said.push(`${event.label} | ${event.detail.text ?? ""}`);
    });
    cleanups.push(async () => stop());
    const attempt = scriptedAttempt({
      taskProcessing: { process: {} },
      script: [runNode("read", READ_LOANS, {}, [], { add: true }), complete("Listed every loan.")],
      before: (made, project) => {
        service = made;
        ids = project;
        // The Flow's recordings are there, and the store holding them cannot be read.
        vi.spyOn(automationStudioFlowRecordingsOf(made), "list").mockRejectedValueOnce(new Error("recording store unreadable"));
      }
    }, cleanups);
    const failure = await attempt.then(() => undefined, (error: unknown) => error);
    // A failed check after the model's work, never a setup step: something was done and spent, and the build says so.
    const diagnostic = (failure as { diagnostic?: { code?: string; stage?: string; issueCodes?: readonly string[]; accounting?: unknown } } | undefined)?.diagnostic;
    expect(diagnostic).toMatchObject({ code: "flow_bootstrap.offline_engine_failed", stage: "post_provider_validation" });
    expect(diagnostic?.accounting).toBeDefined();
    expect(said).toEqual(["The offline check could not run | The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (Error)."]);
    // The answer was stored first: the attempt reached its result and keeps it.
    const owned = service as unknown as Parameters<typeof automationStudioAnswerFirstAttemptStoreOf>[0] & { projectPaths: never; flowPaths: never; projects: never };
    const stored = await automationStudioAnswerFirstAttemptStoreOf(owned, { paths: owned.projectPaths, flows: owned.flowPaths, projects: owned.projects }).latest(ids!.projectId, ids!.flowId);
    expect(stored?.attempt).toMatchObject({ status: "achieved", path: "explore", simulation: { verdict: "not_run", flags: 0 } });
    expect(stored?.result?.rows?.totalRows).toBe(3);
    // The library is read in this process: nothing was sent to a client, so there is nothing to keep of it.
    expect(await automationStudioFlowRecordingsOf(service!).list(ids!.projectId, ids!.flowId)).toEqual([]);
  });

  it("keeps the attempt's recording with the Flow, whole where the attempt reached its result", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const recordings = automationStudioFlowRecordingsOf(lane.fluxiq.programs.automationStudio);
    const list = vi.spyOn(recordings, "list").mockRejectedValue(new Error("recording store unreadable"));
    const run = await lane.run({ spec: kioskSpec() }, { script: [
      { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } },
      (request) => kioskAction("open", "tap", { target: shownId(request, "Night ferry") }),
      (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
      (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }),
      kioskComplete("Bought one Night ferry ticket.")
    ] });
    list.mockRestore();
    expect(run.result).toMatchObject({ endingCode: "offline_engine_failed" });
    const kept = await recordings.list(run.result.projectId!, run.result.flowId!);
    expect(kept.map((recording) => [recording.attemptId, recording.route, recording.way])).toEqual([[run.result.attemptId, "explore", "whole"]]);
  });
});
