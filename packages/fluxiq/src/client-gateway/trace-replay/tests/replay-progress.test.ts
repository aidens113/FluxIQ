// t1099: a client's progress on a running command, recorded live (on an
// ordinary and a durable command, and once on a command already answered),
// replays through a fresh gateway's own intake to `matched`: the same
// disposition at every delivery point, nothing delivered for it.

import { describe, expect, it } from "vitest";
import { ClientGatewayCommandContext, ClientGatewayService, ClientGatewayTraceReplayLedger, replayClientGatewayTrace } from "../../index.ts";
import { clientMessage, openTrace, pairClient, traceScope, waitFor } from "../../tests/trace-tap-support.ts";

const OWNER = { projectId: "project.progress", runId: "run.progress" };
const BINDING = { projectId: "project.progress", runId: "run.progress", flowId: "flow.1", invocationId: "invoke.1", attemptId: "attempt.1", effectOrdinal: 0 };

describe("replaying a recorded session with progress on its commands", () => {
  it("matches the recording at every delivery point", async () => {
    const scope = traceScope();
    const trace = openTrace("trace.replay.progress");
    const ledger = new ClientGatewayTraceReplayLedger(Date.now);
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, trace: scope.source, commandOwner: () => OWNER, resolveCommandLedger: async () => ({ ledger, close: async () => undefined }) });
    const client = await pairClient(gateway, "client.progress");
    const say = (message: unknown) => gateway.receiveRaw(client.sessionId, JSON.stringify(message));

    const press = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.press", timeoutMs: 60_000 }));
    await say(clientMessage("client.action_progress", { commandId: press.commandId, kind: "retrying", reason: "page_changed", seconds: 1 }));
    await say(clientMessage("client.action_progress", { commandId: press.commandId, kind: "acting" }));
    await say(clientMessage("client.action_result", { commandId: press.commandId, status: "succeeded" }));
    await expect(press.result).resolves.toMatchObject({ status: "succeeded" });
    // Late: its command is answered, so it is dropped, and dropped again on replay.
    await say(clientMessage("client.action_progress", { commandId: press.commandId, kind: "humanness" }));

    const durable = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.save", timeoutMs: 60_000 }, { context: ClientGatewayCommandContext.issue(BINDING) }));
    await waitFor(() => client.sent.some((item) => item.type === "server.execute_action" && item.payload.commandId === durable.commandId));
    await say(clientMessage("client.action_progress", { commandId: durable.commandId, kind: "page_loading", reason: "navigation" }));
    await say(clientMessage("client.action_result", { commandId: durable.commandId, status: "succeeded" }));
    await expect(durable.result).resolves.toMatchObject({ status: "completed" });

    await trace.recorder.close({ terminationReason: "completed", terminationDetail: null });
    await gateway.close();

    const events = await trace.store.readEventRange(trace.traceId, 1, Number.MAX_SAFE_INTEGER);
    const dispositions = events.filter((event) => event.kind === "disposition" && event.messageType === "client.action_progress")
      .map((event) => (event.payload.encoding === "json" ? (event.payload.value as { disposition?: unknown; delivered?: unknown }) : null));
    expect(dispositions.map((value) => value?.disposition)).toEqual(["progress_relayed", "progress_relayed", "progress_dropped", "progress_relayed"]);

    const report = await replayClientGatewayTrace({ store: trace.store, traceId: trace.traceId });
    expect(report.divergences).toEqual([]);
    expect(report.verdict).toBe("matched");
  });
});
