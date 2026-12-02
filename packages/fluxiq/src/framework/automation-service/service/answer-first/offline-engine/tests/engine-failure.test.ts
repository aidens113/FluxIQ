// @fluxiq-test-group real-sql
// Through the real service: a Flow whose recordings exist but cannot be read fails its run with the
// cause, under its own code, and only once the attempt's answer is stored, so nothing it found is lost: not its
// result, and not its recording, which the next engine run needs. The chat says why. A lending library is none of the
// Lab's realistic scenarios.
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioActivityHub } from "../../../../../../runtime/activity/index.ts";
import { automationStudioFlowRecordingsOf } from "../../../flow-recordings/index.ts";
import { automationStudioAnswerFirstAttemptStoreOf } from "../../index.ts";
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
    // And its recording is kept with the Flow, under the attempt and the route it explored.
    const kept = await automationStudioFlowRecordingsOf(service!).list(ids!.projectId, ids!.flowId);
    expect(kept.map((recording) => [recording.attemptId, recording.route])).toEqual([[stored!.attempt.attemptId, "explore"]]);
  });
});
