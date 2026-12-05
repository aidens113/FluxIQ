// A state trial on a recording whose run had a secret input: the trace holds a binding to the input, never its
// value, and the trial reads it with the value the run it runs in gives that input, so a Flow that sends what that
// run would is held to the recording as it was made, whatever the recording's own run typed.
import { afterEach, describe, expect, it } from "vitest";
import type { ClientGatewayTraceOperation, ClientGatewayTraceRecordedPayload, ClientGatewayTraceStateDomain } from "../../../../../../client-gateway/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { candidateOf, offlineHarness, requestFor, type OfflineHarness } from "../../tests/offline-harness.ts";
import { runAutomationStudioOfflineStateTrial } from "../../index.ts";

const RECORDED = "heron-gravel-mint-52";
const READING = "pike-orchard-flint-19";

const payloadOf = (answer: ClientGatewayTraceRecordedPayload | null): { rows?: unknown } => (answer?.payload ?? {}) as { rows?: unknown };

/** The example domain's port: one read, whose query is part of what is compared, rows by value. */
const domain: ClientGatewayTraceStateDomain = {
  normalisations: [],
  labelCall: () => "read",
  pageMoveForm: () => "absolute",
  canonicalKey: (operation: ClientGatewayTraceOperation) => JSON.stringify(operation.compared),
  siblingKey: (operation: ClientGatewayTraceOperation) => JSON.stringify(operation.compared),
  waitMs: () => null,
  readAnswer: (answer) => ({
    outcome: answer?.status === "succeeded" ? "succeeded" : "failed",
    position: "here",
    rows: Array.isArray(payloadOf(answer).rows) ? (payloadOf(answer).rows as readonly unknown[]).map((row) => JSON.stringify(row)) : null,
    timedOut: false,
    lost: false
  }),
  isOneTimeLayerAct: () => false,
  handleScope: () => (operation) => operation,
  unansweredCall: () => ({ status: "succeeded", payload: { rows: [] } }),
  computeRead: () => null,
  recordedAnswerFits: () => true
};

let harness: OfflineHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

async function storedText(traceId: string): Promise<string> {
  return JSON.stringify(await harness!.store.readEventRange(traceId, 1, Number.MAX_SAFE_INTEGER));
}

describe("a state trial on a recording made with a secret input", () => {
  it("reads the recording with the value its own run gives the input, and leaves the stored trace as it was", async () => {
    harness = await offlineHarness();
    const recorded = await runWithAutomationStudioRunSecrets({ search: RECORDED }, () => harness!.recordLive(candidateOf({ query: RECORDED, threshold: 10 })));
    const before = await storedText(recorded.traceId);
    expect(before).toContain("[secret input: search]");
    expect(before).not.toContain(RECORDED);

    // Another run, whose secret input `search` holds another value, runs the same Flow with its own value.
    const candidate = candidateOf({ query: READING, threshold: 10 });
    const offline = await runWithAutomationStudioRunSecrets({ search: READING }, () => runAutomationStudioOfflineStateTrial({
      request: requestFor(candidate), ports: harness!.ports, source: { store: harness!.store, traceId: recorded.traceId }, gateway: harness!.gateway, phase: "test", domain, reference: "judged_yes"
    }));

    if (offline.status !== "ran") throw new Error(`refused: ${offline.reasonCode}`);
    expect(offline.engine.gaps).toEqual([]);
    expect(offline.engine.verdict.verdict).toBe("pass");
    expect(await storedText(recorded.traceId)).toBe(before);
  });

  it("holds a run without the input to the binding: what it sends is not what the recording's run sent", async () => {
    harness = await offlineHarness();
    const recorded = await runWithAutomationStudioRunSecrets({ search: RECORDED }, () => harness!.recordLive(candidateOf({ query: RECORDED, threshold: 10 })));
    const candidate = candidateOf({ query: RECORDED, threshold: 10 });

    const offline = await runAutomationStudioOfflineStateTrial({
      request: requestFor(candidate), ports: harness.ports, source: { store: harness.store, traceId: recorded.traceId }, gateway: harness.gateway, phase: "test", domain, reference: "judged_yes"
    });

    if (offline.status !== "ran") throw new Error(`refused: ${offline.reasonCode}`);
    expect(offline.engine.verdict.verdict).not.toBe("pass");
  });
});
