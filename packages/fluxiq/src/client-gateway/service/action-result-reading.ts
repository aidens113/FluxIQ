import { parseAutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";
import { clientGatewayLostAnswerMarker, type ClientGatewayActionResult, type ClientGatewayReportedActionResult, type ClientGatewayReportedActionStatus } from "@fluxiq/contracts/client-gateway";

// How Core reads the action result a client sends, before anything waits on it
// (state-aware recovery plan, C8 and browser contract B3).
//
// A client that lost a command in flight -- its background worker stopped, or
// its channel to the page closed -- does not know whether the act happened. It
// says so with `status: "interrupted"`, or, built before that status existed,
// with `unknown` or `failed` and `payload.status: "interrupted"`. Both are
// interrupted to Core.
//
// Core said on the command whether its act can last (`lasting`), and reads a
// lost answer by that: a lasting act's is `unknown`, its outcome uncertain,
// whatever record came with it, because a client that does not know whether
// the act happened cannot know that it did nothing; one that cannot last is
// `failed` having done nothing, so it may be made again. A lost answer is the
// status, or a payload marker that says the same
// (`CLIENT_GATEWAY_LOST_ANSWER_MARKERS`).
//
// A command that said neither belongs to a domain that decides which of its
// acts commit, and carries it on the result's failure record as `effect`: only
// a record that parses and states `unacted` makes the act a failure, and
// anything else -- `ambiguous`, no record, a record that does not parse -- is
// held uncertain, because a missing acknowledgement is never "did not happen".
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
  /** The result every caller is handed: `interrupted` already read into `unknown` or `failed`, `person_needed` into `failed`. */
  result: ClientGatewayActionResult;
  /** The status the client sent. */
  reportedStatus: ClientGatewayReportedActionStatus;
  /** Whether the client said it lost the command in flight, by status or by payload marker. */
  interrupted: boolean;
  /** The act's effect, when the result tells it: stated on a valid failure record, or `ambiguous` for an uncertain answer. */
  effect?: "unacted" | "ambiguous";
};

/** What a lasting act whose answer was lost is read as, whatever its client said of it. */
const LASTING_ANSWER_LOST: AutomationStudioFailureRecord = Object.freeze({ category: "ambiguous_or_unknown", code: "client_gateway.answer_lost", retryable: false, stage: "execution", effect: "ambiguous" });

/** What an act that cannot last is read as when its answer was lost and its client stated nothing. */
const NOT_LASTING_ANSWER_LOST: AutomationStudioFailureRecord = Object.freeze({ category: "timeout", code: "client_gateway.answer_lost", retryable: true, stage: "execution", effect: "unacted" });

/** `lasting`: whether Core sent the command as one that can make a lasting change; undefined when it said neither. */
export function readClientGatewayActionResult(input: ClientGatewayReportedActionResult, lasting?: boolean): ClientGatewayActionResultReading {
  if (input.status === CLIENT_GATEWAY_PERSON_NEEDED_ACTION_STATUS) return personNeededReading(input);
  const payloadStatus = isRecord(input.payload) ? input.payload.status : undefined;
  const interrupted = input.status === CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS || payloadStatus === CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS;
  if (lasting !== undefined && input.status !== "succeeded" && (interrupted || clientGatewayLostAnswerMarker(input.payload) !== undefined)) return lostReading(input, lasting, interrupted);
  const stated = parseAutomationStudioFailureRecord(input.failure)?.effect;
  const status: ClientGatewayActionResult["status"] = input.status === CLIENT_GATEWAY_INTERRUPTED_ACTION_STATUS
    ? (stated === "unacted" ? "failed" : "unknown")
    : input.status;
  const result: ClientGatewayActionResult = status === input.status ? input as ClientGatewayActionResult : { ...input, status };
  const effect = stated ?? (status === "unknown" ? "ambiguous" : undefined);
  return { result, reportedStatus: input.status, interrupted, ...(effect ? { effect } : {}) };
}

/** A lost answer to a command that said whether its act can last. */
function lostReading(input: ClientGatewayReportedActionResult, lasting: boolean, interrupted: boolean): ClientGatewayActionResultReading {
  if (lasting) return { result: { ...input, status: "unknown", failure: { ...LASTING_ANSWER_LOST } }, reportedStatus: input.status, interrupted, effect: "ambiguous" };
  const said = parseAutomationStudioFailureRecord(input.failure);
  const failure = said?.effect === "unacted" ? said : { ...NOT_LASTING_ANSWER_LOST };
  return { result: { ...input, status: "failed", failure }, reportedStatus: input.status, interrupted, effect: "unacted" };
}

function personNeededReading(input: ClientGatewayReportedActionResult): ClientGatewayActionResultReading {
  const said = parseAutomationStudioFailureRecord(input.failure);
  const failure = said?.category === PERSON_NEEDED_CATEGORY ? said : { category: PERSON_NEEDED_CATEGORY, code: "client.person_needed", retryable: false, ...(said?.effect === undefined ? {} : { effect: said.effect }) } as const;
  return { result: { ...input, status: "failed", failure }, reportedStatus: input.status, interrupted: false, ...(failure.effect === undefined ? {} : { effect: failure.effect }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
