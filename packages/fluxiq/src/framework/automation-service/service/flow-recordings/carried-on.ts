// What an attempt that is carried on goes on recording (t1138): the recording it began, so it ends with one,
// its segments joined in order, across a Core restart too, since it is read from what is stored.
//
// - **It kept one.** This segment's recording is that one and what is recorded from here. While the segment
//   runs, what is kept says `cut`: a Core that dies now takes this segment's recording with it, and what is
//   left would lack it. The segment's end says what is true (`./attempt.ts`).
// - **It kept none, and had sent something** (recordings were off, or Core died before it was kept): what is
//   recorded from here lacks its start, so it is `cut`.
// - **It kept none, and had sent nothing**: its recording begins here, whole. A recording holds the commands its
//   client was sent, so only a step whose call went to the client can be missing from it: Core's own look at where
//   the client stands, or a declaration of the result's processing, answers the attempt without sending anything.
//
// **One seam cannot be joined.** An act that was sent and whose answer never came before the wait: the recording
// does not hold what it did, and neither Core nor the Flow could tell a run that did it from one that did not.
// Where the attempt goes on to send that act again and is answered, the recording holds it after all; until
// then it is `cut`. What the gateway recorded for it when its wait ran out, where the client never said what became
// of it, or what a client came back and said was interrupted or unknown, holds no settled outcome (`lost` in
// `domain.readAnswer`), so it is unanswered here too (`client-gateway/trace-state/recorded-calls.ts`,
// "A lost answer has an answer too", t1142). A client that came back and said, its own kept answer or that it
// never had the command, did answer.

import { clientGatewayTraceStateRecordedCalls, type ClientGatewayTraceOperation, type ClientGatewayTraceStateDomain } from "../../../../client-gateway/index.ts";
import type { AutomationStudioFlowRecording, AutomationStudioFlowRecordings } from "./offline-input.ts";
import { AutomationStudioFlowRecordingTraces } from "./trace-source.ts";

/** The tool that runs a domain's node, the one of Core's own that sends its client a command. */
const RUN_NODE_TOOL_ID = "core.run_node";
/** What every tool of Core's own is named under. */
const CORE_TOOL_PREFIX = "core.";

/** The attempt being carried on, as its press found it (`answer-first/carry-on/hold.ts`). */
export type AutomationStudioFlowRecordingCarriedOn = {
  projectId: string;
  flowId: string;
  attemptId: string;
  /** An attempt already took it: one that opens in its scope after that is another attempt. */
  opened: boolean;
  before: { attempt: { liveSteps: number; path: string }; steps?: readonly unknown[] | undefined };
  acts: { acts: readonly unknown[] } | undefined;
};

export type AutomationStudioFlowRecordingGoingOn = {
  /** The recording the attempt began, where one is kept to go on with. */
  kept?: AutomationStudioFlowRecording | undefined;
  /** Whether what the attempt records lacks something it did, given what this segment has sent. */
  lacks(sent: readonly ClientGatewayTraceOperation[]): boolean;
};

/** What the attempt named by `carriedOn` goes on recording; an attempt that begins here goes on with nothing. */
export async function automationStudioFlowRecordingGoingOn(input: {
  recordings: AutomationStudioFlowRecordings;
  projectId: string;
  flowId: string;
  carriedOn: AutomationStudioFlowRecordingCarriedOn | undefined;
  domain: ClientGatewayTraceStateDomain | undefined;
}): Promise<AutomationStudioFlowRecordingGoingOn> {
  const { recordings, projectId, flowId, carriedOn, domain } = input;
  if (carriedOn === undefined || carriedOn.opened || carriedOn.projectId !== projectId || carriedOn.flowId !== flowId) return { lacks: () => false };
  let kept: AutomationStudioFlowRecording | undefined;
  try {
    kept = await recordings.ofAttempt(projectId, flowId, carriedOn.attemptId);
    if (kept !== undefined) await recordings.mark(projectId, flowId, kept.recordingId, "cut");
  } catch {
    // What it began cannot be read, so what it records from here lacks it. Whether the Flow's recordings can be read at all is the engine's to say.
    return { lacks: () => true };
  }
  if (kept === undefined) return { lacks: () => hadBegun(carriedOn) };
  // A whole one is final, and nothing carries on an attempt that reached its result.
  if (kept.way === "whole") return { lacks: () => true };
  const open: Unanswered = kept.way === "cut" ? "cut" : await unansweredActs(kept, domain);
  return { kept, lacks: (sent) => typeof open === "string" || open.some((key) => !sent.some((operation) => keyOf(operation, domain) === key)) };
}

/** Whether it had sent its client anything a recording would hold (header): a call its client was never there to take left no step and no act. */
function hadBegun({ before, acts }: AutomationStudioFlowRecordingCarriedOn): boolean {
  if (before.attempt.liveSteps === 0 && before.attempt.path === "explore") return false;
  return (acts?.acts.length ?? 0) > 0 || (before.steps ?? []).some(sentToClient);
}

/** A step whose call went to the client: a node run, or a tool its domain declares. Core's own tools answer the attempt and send nothing. */
function sentToClient(step: unknown): boolean {
  const { toolId, actionId } = (step ?? {}) as { toolId?: unknown; actionId?: unknown };
  const tool = typeof toolId === "string" ? toolId : typeof actionId === "string" ? actionId : undefined;
  return tool === undefined || tool === RUN_NODE_TOOL_ID || !tool.startsWith(CORE_TOOL_PREFIX);
}

/** The acts with no answer, by key, or why they cannot be said: the recording already lacks something, or its trace cannot be read. */
type Unanswered = readonly string[] | "cut" | "unreadable";

/** The acts the kept recording sent that no answer came to, or only one that says nothing is known of them (header). */
async function unansweredActs(kept: AutomationStudioFlowRecording, domain: ClientGatewayTraceStateDomain | undefined): Promise<Unanswered> {
  // With no half of the state engine nothing reads the recording, and nothing says which calls are acts.
  if (domain === undefined) return [];
  try {
    const source = await AutomationStudioFlowRecordingTraces.traceOf(kept);
    if (source === undefined) return "unreadable";
    const { calls } = clientGatewayTraceStateRecordedCalls(await source.store.readEventRange(source.traceId, 1, Number.MAX_SAFE_INTEGER));
    const acts = calls.filter((call) => domain.labelCall(call.operation) === "act");
    // The last of a key decides: one sent again and answered is held after all, and one answered before it was sent again is not.
    const last = new Map(acts.map((call) => [keyOf(call.operation, domain), call]));
    return [...last].filter(([, call]) => call.answer === null || domain.readAnswer(call.answer, call).lost).map(([key]) => key);
  } catch {
    return "unreadable";
  }
}

function keyOf(operation: ClientGatewayTraceOperation, domain: ClientGatewayTraceStateDomain | undefined): string {
  return domain === undefined ? operation.key : domain.canonicalKey(operation);
}
