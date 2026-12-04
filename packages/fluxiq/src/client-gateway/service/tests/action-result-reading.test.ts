import { describe, expect, it } from "vitest";
import type { ClientGatewayReportedActionResult } from "@fluxiq/contracts/client-gateway";
import { readClientGatewayActionResult } from "../action-result-reading.ts";

const unacted = { category: "action_failed", code: "web.transport.transient", retryable: true, effect: "unacted" } as const;
const ambiguous = { category: "ambiguous_or_unknown", code: "web.action.unknown", retryable: false, effect: "ambiguous" } as const;

function result(fields: Partial<ClientGatewayReportedActionResult>): ClientGatewayReportedActionResult {
  return { commandId: "command.1", status: "succeeded", ...fields };
}

describe("reading a client's action result", () => {
  const lostFailure = { category: "ambiguous_or_unknown", code: "client_gateway.answer_lost", retryable: false, stage: "execution", effect: "ambiguous" } as const;

  it.each([
    ["a record saying the act may have landed", ambiguous],
    ["a record saying the act did nothing", unacted],
    ["no record", undefined]
  ] as const)("reads `interrupted` with %s as `unknown` and lost: what the call did is never guessed", (_said, failure) => {
    const reading = readClientGatewayActionResult(result({ status: "interrupted", ...(failure === undefined ? {} : { failure }) }));
    expect(reading).toEqual({ result: { commandId: "command.1", status: "unknown", failure: lostFailure }, reportedStatus: "interrupted", interrupted: true, effect: "ambiguous" });
  });

  it("holds `interrupted` uncertain when its record does not parse: a missing answer is never `not landed`", () => {
    const unparsed = readClientGatewayActionResult(result({ status: "interrupted", failure: { effect: "unacted" } as unknown as NonNullable<ClientGatewayReportedActionResult["failure"]> }));
    expect(unparsed.result).toMatchObject({ status: "unknown", failure: lostFailure });
  });

  it("knows the payload marker beside another status as interrupted, and reads it as lost too", () => {
    const committing = result({ status: "unknown", failure: ambiguous, payload: { status: "interrupted", effect: "unknown" } });
    const other = result({ status: "failed", failure: unacted, payload: { status: "interrupted", effect: "unknown" } });
    for (const answer of [committing, other]) {
      expect(readClientGatewayActionResult(answer)).toEqual({ result: { ...answer, status: "unknown", failure: lostFailure }, reportedStatus: answer.status, interrupted: true, effect: "ambiguous" });
    }
  });

  it("reads `person_needed` as a failure that is a person's, with the client's own record where it is one", () => {
    const own = { category: "user_intervention_required", code: "kiosk.age_check", retryable: false, effect: "unacted" } as const;
    expect(readClientGatewayActionResult(result({ status: "person_needed", failure: own }))).toMatchObject({ reportedStatus: "person_needed", interrupted: false, effect: "unacted", result: { status: "failed", failure: own } });
    expect(readClientGatewayActionResult(result({ status: "person_needed" })).result).toMatchObject({ status: "failed", failure: { category: "user_intervention_required", code: "client.person_needed", retryable: false } });
    expect(readClientGatewayActionResult(result({ status: "person_needed", failure: unacted })).result.failure).toEqual({ category: "user_intervention_required", code: "client.person_needed", retryable: false, effect: "unacted" });
  });

  const lost: ClientGatewayReportedActionResult[] = [
    result({ status: "interrupted", failure: unacted }),
    result({ status: "failed", failure: unacted, payload: { status: "interrupted" } })
  ];

  it.each(lost)("holds a lost answer uncertain whatever its client says of the act", (answer) => {
    const { failure: _failure, ...silent } = answer;
    for (const said of [answer, silent, { ...answer, failure: ambiguous }]) {
      expect(readClientGatewayActionResult(said)).toMatchObject({ reportedStatus: answer.status, effect: "ambiguous", result: { status: "unknown", failure: lostFailure } });
    }
  });

  it("holds an answer that says only that nobody knows uncertain, under the client's own code", () => {
    for (const status of ["unknown", "timed_out"] as const) {
      expect(readClientGatewayActionResult(result({ status, failure: unacted }))).toMatchObject({ reportedStatus: status, effect: "ambiguous", result: { status: "unknown", failure: { ...ambiguous, code: unacted.code } } });
      expect(readClientGatewayActionResult(result({ status })).result).toMatchObject({ status: "unknown", failure: { code: "client_gateway.answer_lost", effect: "ambiguous" } });
    }
  });

  it("reads no payload word but `interrupted`: a failure its client said did nothing stays that, whatever word rides beside it", () => {
    for (const word of ["answer_not_kept", "unknown_not_lasting"]) {
      const answer = result({ status: "failed", failure: unacted, payload: { status: word } });
      expect(readClientGatewayActionResult(answer)).toMatchObject({ interrupted: false, effect: "unacted", result: answer });
    }
  });

  it("reads what a client did answer as it came", () => {
    for (const answer of [result({ payload: { status: "interrupted" } }), result({ status: "failed", failure: unacted })]) {
      expect(readClientGatewayActionResult(answer).result).toBe(answer);
    }
  });

  it("leaves an ordinary result as it came", () => {
    const succeeded = result({ payload: { status: "done" } });
    const reading = readClientGatewayActionResult(succeeded);
    expect(reading).toEqual({ result: succeeded, reportedStatus: "succeeded", interrupted: false });
    expect(reading.result).toBe(succeeded);
  });
});
