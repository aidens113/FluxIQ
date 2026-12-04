import { describe, expect, it } from "vitest";
import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import { CLIENT_GATEWAY_COMMAND_RUNNING_CODE } from "../../../../client-gateway/index.ts";
import { environmentCallDid, environmentLostReadFailure, environmentNotLandedFailure, environmentPersonFailure, environmentUncertainFailure, readEnvironmentCallOutcome } from "../index.ts";

const LASTING = ["create_new"];
const unacted = { category: "unexpected_state", code: "kiosk.busy", retryable: true, effect: "unacted" } as const;
const answered = (result: Omit<ClientGatewayActionResult, "commandId">) => ({ status: "answered" as const, result: { commandId: "command", ...result } });

describe("what one call did", () => {
  it("is done where its client and its environment both say so, whatever else its answer holds", () => {
    expect(readEnvironmentCallOutcome("kiosk.press", { consequences: LASTING, outcome: answered({ status: "succeeded", failure: unacted }), result: { status: "succeeded" } })).toEqual({ did: "acted", lost: false });
  });

  it("is unknown where the environment reads a client's success as a failure", () => {
    expect(environmentCallDid({ consequences: LASTING, outcome: answered({ status: "succeeded", failure: unacted }), result: { status: "failed" } })).toBe("unknown");
  });

  it("is nothing only where its client states it of a call it answered, and is never that for a call whose answer is missing, lasting or not", () => {
    expect(environmentCallDid({ consequences: LASTING, outcome: answered({ status: "failed", failure: unacted }) })).toBe("nothing");
    expect(environmentCallDid({ consequences: LASTING, outcome: answered({ status: "failed", failure: { ...unacted, effect: "nothing" } as unknown as typeof unacted }) })).toBe("unknown");
    // No other word beside a failure changes what its client said of the act.
    for (const word of ["answer_not_kept", "unknown_not_lasting"]) expect(environmentCallDid({ consequences: LASTING, outcome: answered({ status: "failed", failure: unacted, payload: { status: word } }) })).toBe("nothing");
    for (const missing of [answered({ status: "unknown", failure: unacted }), answered({ status: "timed_out", failure: unacted })]) {
      for (const consequences of [LASTING, []]) {
        expect(environmentCallDid({ consequences, outcome: missing })).toBe("unknown");
        expect(readEnvironmentCallOutcome("kiosk.press", { consequences, outcome: missing })).toEqual({ did: "unknown", lost: true, failure: { category: "ambiguous_or_unknown", code: "kiosk.busy", retryable: false, effect: "ambiguous" } });
      }
    }
    for (const consequences of [LASTING, []]) {
      expect(readEnvironmentCallOutcome("kiosk.press", { consequences, outcome: { status: "unanswered", code: "client.no_answer" } })).toEqual({ did: "unknown", lost: true, failure: { category: "ambiguous_or_unknown", code: "client.no_answer", retryable: false, effect: "ambiguous" } });
    }
  });

  it("is made again by a lost read, unless it still runs, and by a call the look shows did nothing", () => {
    const lost = { category: "ambiguous_or_unknown", code: "client.no_answer", retryable: false, effect: "ambiguous" } as const;
    expect(environmentLostReadFailure(lost)).toEqual({ category: "timeout", code: "client.no_answer", retryable: true, stage: "dispatch" });
    expect(environmentLostReadFailure({ ...lost, code: CLIENT_GATEWAY_COMMAND_RUNNING_CODE })).toMatchObject({ retryable: false });
    expect(environmentNotLandedFailure(lost)).toMatchObject({ code: "client.no_answer", retryable: true, effect: "unacted" });
  });

  it("is as its client says where the client answered, for a call that cannot last", () => {
    expect(readEnvironmentCallOutcome("kiosk.press", { consequences: [], outcome: answered({ status: "failed", failure: unacted }) })).toEqual({ did: "nothing", lost: false, failure: unacted });
    expect(readEnvironmentCallOutcome("kiosk.press", { consequences: [], outcome: answered({ status: "failed" }) })).toEqual({ did: "unknown", lost: false });
  });

  it("keeps what a client expected and saw on the record of an act nothing settled, and nothing that calls it retryable", () => {
    const record = { category: "unexpected_state", code: "kiosk.gone", retryable: true, transient: true, expected: "Saved", actual: "nothing" } as const;
    expect(environmentUncertainFailure(record)).toEqual({ category: "ambiguous_or_unknown", code: "kiosk.gone", retryable: false, effect: "ambiguous", expected: "Saved", actual: "nothing" });
    // Read before its texts are screened, so it holds none of them.
    expect(readEnvironmentCallOutcome("kiosk.press", { consequences: LASTING, outcome: answered({ status: "failed", failure: record }) }).failure).toEqual({ category: "ambiguous_or_unknown", code: "kiosk.gone", retryable: false, effect: "ambiguous" });
  });

  it("is the person's with what may have been done first", () => {
    expect(environmentPersonFailure(undefined, "unknown", true)).toMatchObject({ category: "user_intervention_required", effect: "ambiguous" });
    expect(environmentPersonFailure({ category: "user_intervention_required", code: "kiosk.age", retryable: false }, "unknown", true)).toMatchObject({ code: "kiosk.age", effect: "ambiguous" });
    expect(environmentPersonFailure(undefined, "nothing", true)).toMatchObject({ effect: "unacted" });
    expect(environmentPersonFailure(undefined, "unknown", false)).not.toHaveProperty("effect");
  });
});
