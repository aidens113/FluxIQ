// t1099: a client's `client.action_progress` on a running command is recorded in
// the trace its command was sent from and fed back in recorded order on replay,
// its command id translated like any answer's. It is never read as the
// command's answer: the recorded run replays to the same results with no gap,
// and the reevaluation port still finds the one `client.action_result` of a
// segment that also holds a progress.

import { describe, expect, it } from "vitest";
import type { ClientGatewayActionProgress, ClientGatewayTraceReevaluation, ClientGatewayTraceReevaluationRequest } from "../../index.ts";
import { recordedTraceEvents } from "../../trace-replay/tests/trace-copy.ts";
import { message, recordEpisode, succeeded, type Script } from "./episode-recording.ts";
import { openTrial, typesOf, withoutCommandId } from "./trial-gateway.ts";

const SEARCH = { actionType: "example.search", lasting: false, parameters: { query: "lamps", page: 1 } };
const CHANGED = { ...SEARCH, parameters: { query: "chairs", page: 1 } };
const OPEN = { actionType: "example.open", lasting: false, parameters: { index: 0 } };

/** Each command says it waits on a new tab, then that it acts, then answers. */
const SCRIPT: Script = (command) => [
  { delayMs: 1, act: (client, commandId) => client.say(message("client.action_progress", { commandId, kind: "page_loading", reason: "new_tab", seconds: 2 })) },
  { delayMs: 2, act: (client, commandId) => client.say(message("client.action_progress", { commandId, kind: "acting" })) },
  { delayMs: 4, act: (client, commandId) => client.say(succeeded(commandId, { answered: command.actionType })) }
];

async function recordSearchThenOpen(traceId: string) {
  return recordEpisode({
    traceId,
    script: SCRIPT,
    drive: async (episode) => {
      await episode.execute(SEARCH);
      await episode.execute(OPEN);
    }
  });
}

describe("a running command's progress in a recorded trace (t1099)", () => {
  it("is recorded with its command's trace, and relayed while that command was awaited", async () => {
    const recorded = await recordSearchThenOpen("trace.progress.recorded");
    const events = await recordedTraceEvents(recorded.trace);
    const progress = events.filter((event) => event.kind === "inbound" && event.messageType === "client.action_progress");
    expect(progress).toHaveLength(4);
    expect(progress.map((event) => event.correlation.commandId)).toEqual([recorded.results[0]!.commandId, recorded.results[0]!.commandId, recorded.results[1]!.commandId, recorded.results[1]!.commandId]);
    const dispositions = events.filter((event) => event.kind === "disposition" && progress.some((inbound) => inbound.eventId === event.correlation.causationEventId));
    expect(dispositions.map((event) => (event.payload.encoding === "json" ? (event.payload.value as { disposition?: unknown }).disposition : null))).toEqual(["progress_relayed", "progress_relayed", "progress_relayed", "progress_relayed"]);
  });

  it("replays the recorded run to the same results with no gap, its progress fed in order with the trial's command ids", async () => {
    const recorded = await recordSearchThenOpen("trace.progress.replay");
    const trial = await openTrial({ store: recorded.trace.store, traceId: recorded.trace.traceId });
    const heard: ClientGatewayActionProgress[] = [];
    trial.gateway.actionProgress.subscribe((progress) => heard.push(progress));

    const first = await trial.execute(SEARCH);
    const second = await trial.execute(OPEN);
    await trial.matcher.settled();
    const report = trial.matcher.report();

    expect(withoutCommandId(first)).toEqual(withoutCommandId(recorded.results[0]!));
    expect(withoutCommandId(second)).toEqual(withoutCommandId(recorded.results[1]!));
    expect(report.refusal).toBeNull();
    expect(report.gaps).toEqual([]);
    expect(report.refusedDeliveries).toEqual([]);
    expect(report.matchedOperations.map((operation) => operation.answeredFrom)).toEqual(["recorded", "recorded"]);
    expect(typesOf(trial.fed)).toEqual(["client.action_progress", "client.action_progress", "client.action_result", "client.action_progress", "client.action_progress", "client.action_result"]);
    expect(heard).toEqual([
      { commandId: first.commandId, kind: "page_loading", reason: "new_tab", seconds: 2 },
      { commandId: first.commandId, kind: "acting" },
      { commandId: second.commandId, kind: "page_loading", reason: "new_tab", seconds: 2 },
      { commandId: second.commandId, kind: "acting" }
    ]);
    await trial.close();
  });

  it("leaves the reevaluation port reading the segment's one result, never a progress", async () => {
    const recorded = await recordSearchThenOpen("trace.progress.reevaluate");
    const asked: ClientGatewayTraceReevaluationRequest[] = [];
    const answer: ClientGatewayTraceReevaluation = { status: "answered", result: { status: "succeeded", payload: { answered: "reevaluated" } } };
    const reevaluate = async (request: ClientGatewayTraceReevaluationRequest): Promise<ClientGatewayTraceReevaluation> => {
      asked.push(request);
      return answer;
    };
    const trial = await openTrial({ store: recorded.trace.store, traceId: recorded.trace.traceId, reevaluator: { reevaluate } });

    const changed = await trial.execute(CHANGED);
    const next = await trial.execute(OPEN);
    await trial.matcher.settled();
    const report = trial.matcher.report();

    expect(withoutCommandId(changed)).toMatchObject({ status: "succeeded", payload: { answered: "reevaluated" } });
    expect(withoutCommandId(next)).toEqual(withoutCommandId(recorded.results[1]!));
    expect(report.gaps).toEqual([]);
    expect(report.matchedOperations.map((operation) => operation.answeredFrom)).toEqual(["reevaluated", "recorded"]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.recordedResult).toMatchObject({ commandId: recorded.results[0]!.commandId, status: "succeeded", payload: { answered: "example.search" } });
    expect(typesOf(trial.fed).slice(0, 3)).toEqual(["client.action_progress", "client.action_progress", "client.action_result"]);
    await trial.close();
  });
});
