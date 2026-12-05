// What an attempt that goes on recording lacks (t1138): an act sent before the wait whose answer never came. The last time
// it was sent decides, both ways: sent again and answered, the recording holds it; answered and then sent again with no
// answer, it does not, until what is recorded from here sends it once more. What the gateway recorded for one when its
// wait ran out, with nothing from the client on what became of it, is no answer either (t1142).
import { describe, expect, it } from "vitest";
import { AutomationStudioGatewayTraceAttemptRecordings } from "../../../../../runtime/recording/gateway-trace/attempt-recording/index.ts";
import { scriptedGatewayRun } from "../../../../../runtime/recording/gateway-trace/attempt-recording/tests/scripted-gateway.ts";
import type { ClientGatewayTraceEvent, ClientGatewayTraceOperation, ClientGatewayTraceStateDomain } from "../../../../../client-gateway/index.ts";
import { automationStudioFlowRecordingAttempt, AutomationStudioFlowRecordingTraces, type AutomationStudioFlowRecording, type AutomationStudioFlowRecordings } from "../index.ts";
import { automationStudioFlowRecordingGoingOn } from "../carried-on.ts";

const AT = { projectId: "project.going-on", flowId: "flow.going-on" };

/** Every call an act, and the same act where it adds to the same item, whatever it adds. An answer that gave up waiting says so. */
const ITEMS = {
  labelCall: () => "act",
  canonicalKey: (operation: ClientGatewayTraceOperation) => (operation.compared.parameters as { item: string }).item,
  readAnswer: (answer: { status?: unknown; payload?: { status?: unknown } } | null) => ({
    outcome: "succeeded",
    position: null,
    rows: null,
    timedOut: answer?.status === "timed_out",
    lost: answer?.status === "timed_out" || answer?.status === "interrupted" || answer?.status === "unknown" || answer?.payload?.status === "interrupted"
  })
} as unknown as ClientGatewayTraceStateDomain;

/** What the gateway records in place of an answer that never came, its client not there to say what became of the command. */
function lostAnswer(answer: ClientGatewayTraceEvent, kind: "wait_ran_out" | "interrupted" | "unknown"): ClientGatewayTraceEvent {
  const commandId = answer.correlation.commandId;
  expect(commandId).toEqual(expect.any(String));
  if (kind === "interrupted") return { ...answer, payload: { encoding: "text", text: JSON.stringify({ payload: { commandId, status: "unknown", error: "environment_client.interrupted", payload: { status: "interrupted", effect: "unknown" } } }) } };
  if (kind === "unknown") return { ...answer, payload: { encoding: "text", text: JSON.stringify({ payload: { commandId, status: "unknown", payload: {} } }) } };
  const result = { commandId, status: "timed_out", message: "Client action timed out after 1ms." };
  return { ...answer, kind: "synthesized", messageType: "server.execute_action", payload: { encoding: "json", value: { outcome: "answer_never_came", reconcileState: null, waitMs: 1, result } } };
}

/** The recording of an attempt that sent an act for each of `items`, in order; the answer to those at `unanswered` never came, and `lost` is what stands in its place. */
async function recorded(items: readonly string[], unanswered: readonly number[], lost: "nothing" | "wait_ran_out" | "interrupted" | "unknown" = "nothing"): Promise<AutomationStudioFlowRecording> {
  const recordings = new AutomationStudioGatewayTraceAttemptRecordings();
  let recording: AutomationStudioFlowRecording | undefined;
  let whole: Awaited<ReturnType<typeof AutomationStudioFlowRecordingTraces.traceOf>>;
  await automationStudioFlowRecordingAttempt({ owner: {}, ...AT, buildId: "build.going-on", place: "", traceStateDomain: ITEMS, recordings, carriedOn: undefined }, async (offline, identify) => {
    identify(() => ({ attemptId: "attempt.1", path: "explore", status: "waiting_for_person" }));
    await scriptedGatewayRun({ steps: items.length, trace: recordings.gatewaySource(undefined), extra: (index) => ({ item: items[index]! }) });
    recording = offline.currentRecording();
    whole = await AutomationStudioFlowRecordingTraces.traceOf(recording!);
    return { attempt: { attemptId: "attempt.1", path: "explore", status: "waiting_for_person" } };
  });
  const source = whole!;
  const events = await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER);
  let answer = -1;
  // Once in some hundreds of runs a random id holds a digit run that reads as a card number, and its message is withheld: not what this is about.
  if (events.some((event) => event.redactions.length > 0)) return await recorded(items, unanswered, lost);
  const held = events.flatMap((event) => {
    if (event.kind !== "inbound" || event.messageType !== "client.action_result") return [event];
    answer += 1;
    if (!unanswered.includes(answer)) return [event];
    return lost === "nothing" ? [] : [lostAnswer(event, lost)];
  });
  expect(answer).toBe(items.length - 1);
  const store = { readEventRange: async () => held } as unknown as typeof source.store;
  return AutomationStudioFlowRecordingTraces.attach({ ...recording!, way: "part" }, async () => ({ ...source, store }));
}

async function goingOn(kept: AutomationStudioFlowRecording) {
  const recordings = { ofAttempt: async () => kept, mark: async () => undefined } as unknown as AutomationStudioFlowRecordings;
  const on = await automationStudioFlowRecordingGoingOn({ recordings, ...AT, domain: ITEMS, carriedOn: { ...AT, attemptId: "attempt.1", opened: false, before: { attempt: { liveSteps: kept.operations.length, path: "explore" } }, acts: undefined } });
  const sending = (item: string) => kept.operations.filter((operation) => ITEMS.canonicalKey(operation) === item).slice(0, 1);
  return { lacks: on.lacks, sending };
}

describe("an act sent more than once before the wait", () => {
  it("is held where it was sent with no answer, then sent again and answered", async () => {
    const { lacks } = await goingOn(await recorded(["bolt", "nut", "bolt"], [0]));
    expect(lacks([])).toBe(false);
  });

  it("is cut where it was answered, then sent again and not, until it is sent once more", async () => {
    const { lacks, sending } = await goingOn(await recorded(["bolt", "nut", "bolt"], [2]));
    expect(lacks([])).toBe(true);
    expect(sending("nut")).toHaveLength(1);
    expect(lacks(sending("nut"))).toBe(true);
    expect(lacks(sending("bolt"))).toBe(false);
  });

  it("is told apart from another act: the one not answered is the one it lacks", async () => {
    const { lacks, sending } = await goingOn(await recorded(["bolt", "nut"], [1]));
    expect(lacks([])).toBe(true);
    expect(lacks(sending("bolt"))).toBe(true);
    expect(lacks(sending("nut"))).toBe(false);
  });
});

describe("an act whose wait ran out or whose answer was lost before the wait for a person", () => {
  it.each(["wait_ran_out", "interrupted", "unknown"] as const)("is not held when recorded as %s, until it is sent once more", async (lost) => {
    const { lacks, sending } = await goingOn(await recorded(["bolt", "nut"], [1], lost));
    expect(lacks([])).toBe(true);
    expect(lacks(sending("bolt"))).toBe(true);
    expect(lacks(sending("nut"))).toBe(false);
  });
});
