// A call's money: what the run's budget and the build's purse hold for it before
// each provider request, and what each request is charged.
//
// **Every request, not only the last (t1131 finding 5).** A call asks a failing
// provider again inside itself until it is answered (`../../models/retry/call.ts`).
// It was held once and charged once, by how its last request ended, so a request
// that was sent, billed and lost on the way cost nothing, and a call that kept
// meeting that fault was paid for without end while neither ledger moved. So a
// failed request is charged as it fails, by the one rule
// (`../../models/failures/charge.ts`), and the next is held again, in both, before
// it is waited for. A refusal of that hold is how a call that keeps paying ends.
//
// **A request that cost nothing keeps the hold it has.** One the provider refused
// before generating, or that was never sent, charges nothing and needs no new one:
// charging refused judge calls their holds once emptied a purse for calls nobody
// billed (`run-mwodpw10-3d5748ab`, t966), and a call in flight counts once against
// the ledger however long it waits for an outage.
//
// Each charged request is a line of its own on the run's receipt, under the call's
// request id and its ordinal (`.ask2`), since a ledger takes a request id once.

import { automationStudioLlmProviderFailureCharge, type AutomationStudioLlmProviderFailureCharge, type normalizedAutomationStudioLlmProviderFailure } from "../../models/failures/index.ts";
import type { AutomationStudioLlmDiagnostic } from "../../models/limits/index.ts";
import type { AutomationStudioLlmRunCallOutcome } from "../run-call-record.ts";
import type { AutomationStudioLlmRunBudgetLedger, AutomationStudioLlmRunBudgetLease, AutomationStudioLlmRunBudgetReservationInput } from "../run-budget.ts";
import { automationStudioLlmBuildPurseHoldCall } from "./harness-hold.ts";
import type { AutomationStudioLlmUsageSummary } from "../../models/contracts/index.ts";

type ProviderFailure = ReturnType<typeof normalizedAutomationStudioLlmProviderFailure>;
type PurseHold = Extract<NonNullable<ReturnType<typeof automationStudioLlmBuildPurseHoldCall>>, { ok: true }>["hold"];

export class AutomationStudioLlmCallAdmission {
  private lease: AutomationStudioLlmRunBudgetLease | undefined;
  private hold: PurseHold | undefined;
  private asks = 0;
  /** Held for a request that has not been sent: given back, never charged. */
  private unsent = false;

  constructor(private readonly input: {
    runBudget: AutomationStudioLlmRunBudgetLedger | undefined;
    /** What the run's budget reserves for one request. Absent, the call is under no run budget. */
    reservation: AutomationStudioLlmRunBudgetReservationInput | undefined;
    /** What the build's purse holds one request at. */
    purse: Parameters<typeof automationStudioLlmBuildPurseHoldCall>[0];
  }) {}

  /** Hold the next request in both ledgers, or answer why it may not be sent. */
  admit(): AutomationStudioLlmDiagnostic | undefined {
    this.asks += 1;
    const { runBudget, reservation, purse } = this.input;
    if (runBudget && reservation) {
      const reserved = runBudget.reserve({ ...reservation, requestId: askId(reservation.requestId, this.asks) });
      if (!reserved.ok) return { severity: "error", code: reserved.diagnostic.code, message: reserved.diagnostic.message };
      this.lease = reserved.lease;
    }
    const held = automationStudioLlmBuildPurseHoldCall(purse);
    if (held && !held.ok) {
      this.lease?.release();
      this.lease = undefined;
      return held.diagnostic;
    }
    this.hold = held?.hold;
    this.unsent = true;
    return undefined;
  }

  /** The held request goes out. */
  sending(): void {
    this.unsent = false;
  }

  /**
   * A failed request that is to be asked again: charged, and the next held. Answers
   * why another may not be sent, where it may not.
   */
  again(failure: ProviderFailure): AutomationStudioLlmDiagnostic | undefined {
    const charge = automationStudioLlmProviderFailureCharge(failure);
    if (charge.kind === "nothing") return undefined;
    this.charge(charge, { validationOk: false, issueCodes: [failure.code] });
    return this.admit();
  }

  /** The call ended on a failure. `charged` says `again` has charged it already. */
  failed(failure: ProviderFailure, outcome: AutomationStudioLlmRunCallOutcome, charged: boolean): void {
    if (this.unsent) {
      this.lease?.release();
      this.hold?.release();
      return this.settled();
    }
    // Charged by `again`, and what is held now was held for nothing that cost anything.
    const charge: AutomationStudioLlmProviderFailureCharge = charged ? { kind: "nothing" } : automationStudioLlmProviderFailureCharge(failure);
    // A request that was never sent is no call of the purse's: its hold is given back rather than settled at nothing.
    if (charge.kind === "nothing" && failure.provenance.providerInvocation === "not_attempted") {
      this.lease?.complete(UNBILLED, outcome);
      this.hold?.release();
      return this.settled();
    }
    this.charge(charge, outcome);
  }

  /** The call answered: charged what it reported, or its hold where it reported nothing. */
  answered(usage: AutomationStudioLlmUsageSummary | undefined, outcome: AutomationStudioLlmRunCallOutcome): void {
    this.charge(usage ? { kind: "measured", usage } : { kind: "held" }, outcome);
  }

  /** The call ended with nothing to say of what it cost, whatever was in flight: nothing held is left behind. */
  abandoned(): void {
    this.lease?.release();
    this.hold?.release();
    this.settled();
  }

  private charge(charge: AutomationStudioLlmProviderFailureCharge, outcome: AutomationStudioLlmRunCallOutcome): void {
    const usage = charge.kind === "nothing" ? UNBILLED : charge.kind === "measured" ? charge.usage : undefined;
    this.lease?.complete(usage, outcome);
    this.hold?.settle(usage);
    this.settled();
  }

  private settled(): void {
    this.lease = undefined;
    this.hold = undefined;
    this.unsent = false;
  }
}

/** What a request that cost nothing is charged: recorded as a call that cost 0. */
const UNBILLED: AutomationStudioLlmUsageSummary = { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 };

/** A ledger takes a request id once, so a call's later asks are told apart by their ordinal, within the id's own length. */
function askId(requestId: string, ask: number): string {
  if (ask === 1) return requestId;
  const ordinal = `.ask${ask}`;
  return `${requestId.slice(0, REQUEST_ID_LENGTH - ordinal.length)}${ordinal}`;
}

/** As long as a ledger's request id may be (`../../agents/ledger/ledger.ts`). */
const REQUEST_ID_LENGTH = 200;
