// @fluxiq-test-group real-sql
// Reading a run's detail: the typed runtime store first, then the legacy JSON detail, then a rebuild from the run's session for a run
// neither store holds. A typed store that is configured but cannot be opened or read is an error. Read as "not held", it sent the
// read on to the rebuild, which saved the bare session projection over a run that was stored all along.
//
// The completed run is a saved Flow's replay inside a FluxNode run (`../../fluxnode/tests/harness/fluxnode-harness.ts`): the run of the Flow
// the engine traced, whose detail the service stores under its own session.
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { ProgramJsonStore } from "../../../../persistence/program-state/storage.ts";
import { AutomationStudioProjectRuntimeStreamStore } from "../../../../persistence/automation/index.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";

// Heavy service test: under full-suite load it ran past the 15 s default (t289).
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A FluxNode that explored once, then a replay of its saved Flow: the replay's own run of the Flow is the completed run read here. */
async function completedRun() {
  const h = await fluxNodeHarness(cleanups);
  await h.learned();
  const exploredIds = new Set((await h.sessionsOf(await h.projectIdOf())).map((session) => session.runId));
  const replay = await (await h.start({ name: "library.find-loans", inputs: { title: "Clock" } })).end;
  expect(replay.result).toMatchObject({ status: "achieved", path: "replayed" });
  const projectId = replay.result.projectId!;
  const sessions = await h.sessionsOf(projectId);
  // The replay's own session: the one that did not exist before it.
  const flowRun = sessions.filter((session) => session.status === "succeeded" && !exploredIds.has(session.runId)).at(-1);
  if (!flowRun) throw new Error(`the replay left no run of the Flow: ${JSON.stringify(sessions.map((session) => [session.runId, session.status]))}`);
  const stored = await h.service.getFlowRunDetail(projectId, flowRun.runId);
  expect(stored?.summary.runId).toBe(flowRun.runId);
  expect(stored?.metadata?.partialWriteRecovery).toBeUndefined();
  return { h, projectId, runId: flowRun.runId };
}

describe("reading a run's detail", () => {
  it("fails when the typed store cannot read the run, and writes nothing over it", async () => {
    const { h, projectId, runId } = await completedRun();
    vi.spyOn(AutomationStudioProjectRuntimeStreamStore.prototype, "getRunDetail").mockRejectedValueOnce(new Error("database disk image is malformed"));

    await expect(h.service.getFlowRunDetail(projectId, runId)).rejects.toThrow("database disk image is malformed");

    vi.restoreAllMocks();
    const after = await h.service.getFlowRunDetail(projectId, runId);
    expect(after?.summary.status).toBe("succeeded");
    expect(after?.metadata?.partialWriteRecovery).toBeUndefined();
  });

  it("fails when the configured typed store cannot be opened, and writes nothing over the run", async () => {
    const { h, projectId, runId } = await completedRun();
    vi.spyOn(AutomationStudioProjectRuntimeStreamStore, "open").mockRejectedValueOnce(new Error("database is locked"));

    await expect(h.service.getFlowRunDetail(projectId, runId)).rejects.toThrow("database is locked");

    vi.restoreAllMocks();
    expect((await h.service.getFlowRunDetail(projectId, runId))?.metadata?.partialWriteRecovery).toBeUndefined();
  });

  it("still rebuilds, and keeps, a run neither store holds from its session", async () => {
    const { h, projectId, runId } = await completedRun();
    const session = await h.service.getRuntimeSession(projectId, runId);
    const orphanRunId = `${runId}.orphan`;
    // A session whose detail was never saved, as a crash between the two writes leaves it.
    const sessionFile = path.join(h.dataDir, "programs", "automation-studio", "projects", projectId, "runtime", "sessions", `${orphanRunId}.json`);
    await new ProgramJsonStore<JsonObject>(sessionFile, () => ({})).write({ session: { ...session!, runId: orphanRunId } as unknown as JsonObject });

    const rebuilt = await h.service.getFlowRunDetail(projectId, orphanRunId);
    expect(rebuilt?.summary).toMatchObject({ runId: orphanRunId, status: "succeeded" });
    expect(rebuilt?.metadata?.partialWriteRecovery).toMatchObject({ source: "runtime-session" });
    await expect(h.service.getFlowRunDetail(projectId, orphanRunId)).resolves.toMatchObject({ metadata: { partialWriteRecovery: { source: "runtime-session" } } });
  });

  it("reads nothing for a run that has no detail and no session", async () => {
    const { h, projectId } = await completedRun();
    await expect(h.service.getFlowRunDetail(projectId, "run.never-started")).resolves.toBeNull();
  });
});
