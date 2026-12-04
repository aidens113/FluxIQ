// @fluxiq-test-group real-sql
// The service wiring of two runtime-session modules, on the sessions a FluxNode run leaves: the sweep that ends the runs a dead process
// left `running` or `queued` (`service/runtime-session/orphaned-run-sweep.ts`), and the recorder that puts a late action result on its
// run's detail (`service/runtime-session/late-action-result.ts`), fed by the gateway.
//
// Where this differs from the removed `startRuntimeSession` version:
// - the sessions are a real FluxNode run's (`../service/fluxnode/tests/harness/fluxnode-harness.ts`), written back as the process that
//   ran them last left them (session files, summary and detail, as a running run writes them), and the service that wrote them closed;
// - the project's next adaptive run held off by a leftover `queued` session (`admitAutomationStudioRuntimeSession`) is asserted where it
//   lives, `../service/runtime-session/tests/admission.test.ts` (the adaptive cases): no FluxNode run is an adaptive run;
// - a run ended `interrupted` being run again under its id: nothing starts a run under an existing id any more (the removed
//   `runRuntimeSession({ runId })`), so there is nothing to refuse;
// - "one this process started is never swept" is asserted where the sweep is decided, `../service/runtime-session/tests/orphaned-run-sweep.test.ts:66`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService } from "../../../client-gateway/index.ts";
import type { AutomationStudioRuntimeSession } from "../../../flows/authoring/model/index.ts";
import { fluxNodeHarness } from "../service/fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A FluxNode run held and then cancelled, so it has a stored session; then written as the process that ran it last left it, and that service closed. */
async function leftBy(status: "running" | "queued") {
  const h = await fluxNodeHarness(cleanups);
  const held = await h.hold();
  const session = await held.session();
  await held.cancel();
  // A run left queued never started: it has no `startedAt`, only the moment it was queued, in an earlier process.
  const { finishedAt: _ended, startedAt: _started, ...unended } = session;
  const left: AutomationStudioRuntimeSession = status === "running" ? { ...unended, status, startedAt: 1_000, queuedAt: 1_000 } : { ...unended, status, queuedAt: 1_000 };
  await (h.service as unknown as { writeRuntimeSession(projectId: string, session: AutomationStudioRuntimeSession): Promise<void> }).writeRuntimeSession(held.projectId, left);
  await h.service.close();
  return { h, projectId: held.projectId, session };
}

describe("after a restart", () => {
  it("a run the dead process left running is ended interrupted, its last lasting act unknown, on the session and the run detail", async () => {
    const { h, projectId, session } = await leftBy("running");

    await h.restartCore();
    const sessions = await h.service.listRuntimeSessions(projectId);

    const orphan = sessions.find((item) => item.runId === session.runId);
    expect(orphan).toMatchObject({ status: "interrupted", metadata: { interruption: { state: "interrupted", reason: "process_ended", sessionStatus: "running", lastingAct: "unknown" } } });
    expect(orphan?.trace?.message).toContain("interrupted");
    const detail = await h.detailOf(projectId, session.runId);
    expect(detail).toMatchObject({ summary: { status: "interrupted" }, metadata: { interruption: { state: "interrupted", lastingAct: "unknown" } } });
  });

  it("a run the dead process left queued is ended interrupted, which never acted", async () => {
    const { h, projectId, session } = await leftBy("queued");

    await h.restartCore();

    const swept = await h.service.getRuntimeSession(projectId, session.runId);
    expect(swept, JSON.stringify(swept)?.slice(0, 500)).toMatchObject({ status: "interrupted", metadata: { interruption: { state: "interrupted", reason: "process_ended", sessionStatus: "queued", lastingAct: "none" } } });
    expect(swept?.trace?.message).toContain("before it started");
    await expect(h.detailOf(projectId, session.runId)).resolves.toMatchObject({ summary: { status: "interrupted" }, metadata: { interruption: { sessionStatus: "queued", lastingAct: "none" } } });
  });

  it("the run list shows the orphan ended, not running", async () => {
    const { h, projectId, session } = await leftBy("running");

    await h.restartCore();

    const page = await h.service.listRuntimeSessionSummaries(projectId);
    expect(page.runs.find((run) => run.runId === session.runId)?.status).toBe("interrupted");
  });
});

describe("a late action result", () => {
  it("reaches its run's detail from the gateway, and the caller keeps the outcome it was given", async () => {
    const h = await fluxNodeHarness(cleanups);
    const { result } = await h.learned();
    const projectId = result.projectId!;
    const [session] = await h.sessionsOf(projectId);
    const gateway = new ClientGatewayService({ commandTimeoutMs: 20, commandOwner: () => ({ projectId, runId: session!.runId }) });
    const recorded: Promise<boolean>[] = [];
    gateway.onLateActionResult((late) => {
      recorded.push(h.service.lateActionResults.record(late));
    });
    const client = gateway.connect({ socket: { send: () => undefined } });
    await gateway.receive(client.sessionId, { id: "hello", type: "client.hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload: { clientId: "extension.late", clientType: "extension", name: "Extension" } });
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === client.sessionId);
    await gateway.approvePairing(pairing?.pairingCode ?? "", { approvedByUserId: "user.late" });

    const response = gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.press" });
    await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
    await gateway.receive(client.sessionId, { id: "late", type: "client.action_result", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload: { commandId: response.commandId, status: "interrupted", message: "words from the page", failure: { category: "ambiguous_or_unknown", code: "web.action.unknown", retryable: false, effect: "ambiguous" } } });

    expect(await Promise.all(recorded)).toEqual([true]);
    await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
    const detail = await h.detailOf(projectId, session!.runId);
    expect(detail?.metadata?.lateActionResults).toEqual([expect.objectContaining({ commandId: response.commandId, closedAs: "timed_out", status: "unknown", reportedStatus: "interrupted", interrupted: true, effect: "ambiguous" })]);
    expect(JSON.stringify(detail)).not.toContain("words from the page");
    await gateway.close();
  });
});
