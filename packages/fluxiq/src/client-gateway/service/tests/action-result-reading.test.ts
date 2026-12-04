import { describe, expect, it } from "vitest";
import type { ClientGatewayReportedActionResult } from "@fluxiq/contracts/client-gateway";
import { readClientGatewayActionResult } from "../action-result-reading.ts";

const unacted = { category: "action_failed", code: "web.transport.transient", retryable: true, effect: "unacted" } as const;
const ambiguous = { category: "ambiguous_or_unknown", code: "web.action.unknown", retryable: false, effect: "ambiguous" } as const;

function result(fields: Partial<ClientGatewayReportedActionResult>): ClientGatewayReportedActionResult {
  return { commandId: "command.1", status: "succeeded", ...fields };
}

describe("reading a client's action result", () => {
  it("reads `interrupted` on a committing act as `unknown`, its outcome uncertain", () => {
    const reading = readClientGatewayActionResult(result({ status: "interrupted", failure: ambiguous }));
    expect(reading).toMatchObject({ reportedStatus: "interrupted", interrupted: true, effect: "ambiguous", result: { status: "unknown", failure: ambiguous } });
  });

  it("reads `interrupted` on an act the domain says did nothing as `failed`", () => {
    const reading = readClientGatewayActionResult(result({ status: "interrupted", failure: unacted }));
    expect(reading).toMatchObject({ reportedStatus: "interrupted", interrupted: true, effect: "unacted", result: { status: "failed", failure: unacted } });
  });

  it("holds `interrupted` uncertain when nothing says the act did nothing: a missing answer is never `not landed`", () => {
    expect(readClientGatewayActionResult(result({ status: "interrupted" }))).toMatchObject({ interrupted: true, effect: "ambiguous", result: { status: "unknown" } });
    const unparsed = readClientGatewayActionResult(result({ status: "interrupted", failure: { effect: "unacted" } as unknown as NonNullable<ClientGatewayReportedActionResult["failure"]> }));
    expect(unparsed.result.status).toBe("unknown");
  });

  it("still accepts today's wire statuses with the payload marker, unchanged, and knows them as interrupted", () => {
    const committing = result({ status: "unknown", failure: ambiguous, payload: { status: "interrupted", effect: "unknown" } });
    const other = result({ status: "failed", failure: unacted, payload: { status: "interrupted", effect: "unknown" } });
    expect(readClientGatewayActionResult(committing)).toMatchObject({ reportedStatus: "unknown", interrupted: true, effect: "ambiguous" });
    expect(readClientGatewayActionResult(committing).result).toBe(committing);
    expect(readClientGatewayActionResult(other)).toMatchObject({ reportedStatus: "failed", interrupted: true, effect: "unacted" });
    expect(readClientGatewayActionResult(other).result).toBe(other);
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

  it.each(lost)("holds a lost answer uncertain, lasting or not, whatever its client says of the act", (answer) => {
    const { failure: _failure, ...silent } = answer;
    for (const lasting of [true, false]) {
      for (const said of [answer, silent, { ...answer, failure: ambiguous }]) {
        expect(readClientGatewayActionResult(said, lasting)).toMatchObject({ reportedStatus: answer.status, effect: "ambiguous", result: { status: "unknown", failure: { category: "ambiguous_or_unknown", code: "client_gateway.answer_lost", retryable: false, effect: "ambiguous" } } });
      }
    }
  });

  it.each([true, false])("holds an answer that says only that nobody knows uncertain, under the client's own code (lasting: %s)", (lasting) => {
    for (const status of ["unknown", "timed_out"] as const) {
      expect(readClientGatewayActionResult(result({ status, failure: unacted }), lasting)).toMatchObject({ reportedStatus: status, effect: "ambiguous", result: { status: "unknown", failure: { ...ambiguous, code: unacted.code } } });
      expect(readClientGatewayActionResult(result({ status }), lasting).result).toMatchObject({ status: "unknown", failure: { code: "client_gateway.answer_lost", effect: "ambiguous" } });
    }
  });

  it("reads no payload word but `interrupted`: a failure its client said did nothing stays that, whatever word rides beside it", () => {
    for (const word of ["answer_not_kept", "unknown_not_lasting"]) {
      const answer = result({ status: "failed", failure: unacted, payload: { status: word } });
      for (const lasting of [true, false, undefined]) expect(readClientGatewayActionResult(answer, lasting)).toMatchObject({ interrupted: false, effect: "unacted", result: answer });
    }
  });

  it("reads what a client did answer the same, lasting or not", () => {
    for (const answer of [result({ payload: { status: "interrupted" } }), result({ status: "failed", failure: unacted })]) {
      for (const lasting of [true, false]) expect(readClientGatewayActionResult(answer, lasting).result).toBe(answer);
    }
  });

  it("leaves an ordinary result as it came", () => {
    const succeeded = result({ payload: { status: "done" } });
    const reading = readClientGatewayActionResult(succeeded);
    expect(reading).toEqual({ result: succeeded, reportedStatus: "succeeded", interrupted: false });
    expect(reading.result).toBe(succeeded);
  });
});
