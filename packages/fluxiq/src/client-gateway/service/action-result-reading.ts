import { parseAutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { ClientGatewayActionResult, ClientGatewayReportedActionResult, ClientGatewayReportedActionStatus } from "@fluxiq/contracts/client-gateway";
import { clientGatewayLostAnswerFailure } from "./lost-answer/index.ts";

// How Core reads the action result a client sends, before anything waits on it
// (state-aware recovery plan, C8 and browser contract B3).
//
// A client that lost a command in flight -- its background worker stopped, or
// its channel to the page closed -- does not know whether the act happened. It
// says so with `status: "interrupted"`, or with `payload.status: "interrupted"`
// beside another status. Both are interrupted to Core.
//
// A lost answer has one rule, whether the command's act can last or not
// (`ClientGatewayActionCommand.lasting`, which every command carries): it is
// `unknown`, its outcome uncertain, whatever record came with it, because a
// client that does not know whether the act happened cannot know that it did
// nothing. That an act cannot last says what a second one would cost, never
// what the first one did. A lost answer is `interrupted`, `unknown` or
// `timed_out`; what the call did is settled by looking, never by its record.
//
// A client that met what only a person can get past says `person_needed`. Core
// reads it as `failed` whose record is of category `user_intervention_required`,
// which every path already takes to the person: the client's own record when it
// is one, and otherwise a record made here that keeps what it said of the act.

/** The client's word for a command it lost in flight. */
export const CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS = "interrupted";

/** The client's word for a command that met what only a person can get past. */
export const CLIENT_GATEWAY_PERSON_NEEDED_ACTION_STATUS = "person_needed";

/** The category every path reads as a person's to clear. */
const PERSON_NEEDED_CATEGORY = "user_intervention_required";

/** A client's action result as Core reads it. */
export type ClientGatewayActionResultReading = {
  /** The result every caller is handed: `interrupted` already read into `unknown`, `person_needed` into `failed`. */
  result: ClientGatewayActionResult;
  /** The status the client sent. */
  reportedStatus: ClientGatewayReportedActionStatus;
  /** Whether the client said it lost the command in flight, by status or by payload marker. */
  interrupted: boolean;
  /** The act's effect, when the result tells it: stated on a valid failure record, or `ambiguous` for an uncertain answer. */
  effect?: "unacted" | "ambiguous";
};

/** Whether a client's answer holds no settled outcome of the command (`interrupted`, `unknown`, or `timed_out`). */
export function clientGatewayActionResultIsLost(input: { readonly status?: unknown; readonly payload?: unknown }): boolean {
  if (input.status === CLIENT_GATEWAY_PERSON_NEEDED_ACTION_STATUS || input.status === "succeeded") return false;
  if (hasInterruptedStatus(input)) return true;
  return input.status === "unknown" || input.status === "timed_out";
}

function hasInterruptedStatus(input: { readonly status?: unknown; readonly payload?: unknown }): boolean {
  const payloadStatus = isRecord(input.payload) ? input.payload.status : undefined;
  return input.status === CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS || payloadStatus === CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS;
}

export function readClientGatewayActionResult(input: ClientGatewayReportedActionResult): ClientGatewayActionResultReading {
  if (input.status === CLIENT_GATEWAY_PERSON_NEEDED_ACTION_STATUS) return personNeededReading(input);
  const interrupted = hasInterruptedStatus(input);
  if (clientGatewayActionResultIsLost(input)) {
    if (interrupted) return lostReading(input, clientGatewayLostAnswerFailure(), true);
    return lostReading(input, clientGatewayLostAnswerFailure(parseAutomationStudioFailureRecord(input.failure)?.code), false);
  }
  const result = input as ClientGatewayActionResult;
  const effect = parseAutomationStudioFailureRecord(input.failure)?.effect;
  return { result, reportedStatus: input.status, interrupted, ...(effect ? { effect } : {}) };
}

/** A lost answer, whether its act can last or not. */
function lostReading(input: ClientGatewayReportedActionResult, failure: AutomationStudioFailureRecord, interrupted: boolean): ClientGatewayActionResultReading {
  return { result: { ...input, status: "unknown", failure }, reportedStatus: input.status, interrupted, effect: "ambiguous" };
}

function personNeededReading(input: ClientGatewayReportedActionResult): ClientGatewayActionResultReading {
  const said = parseAutomationStudioFailureRecord(input.failure);
  const failure = said?.category === PERSON_NEEDED_CATEGORY ? said : { category: PERSON_NEEDED_CATEGORY, code: "client.person_needed", retryable: false, ...(said?.effect === undefined ? {} : { effect: said.effect }) } as const;
  return { result: { ...input, status: "failed", failure }, reportedStatus: input.status, interrupted: false, ...(failure.effect === undefined ? {} : { effect: failure.effect }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
