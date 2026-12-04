import { ClientGatewayCommandLedgerController as Rules, type ClientGatewayCommandClaim, type ClientGatewayCommandReceipt, type ClientGatewayCommandRecord } from "../../../../../client-gateway/service/command-ledger/index.ts";
import type { AutomationStudioCommandConsumptionOwner } from "./contracts.ts";

/** A command's record as storage last held it, and whether its outcome was ever unknown. */
export type AutomationStudioCommandFacts = { record: ClientGatewayCommandRecord; everUnknown: boolean };
type Consumed = { ticket: object; claimDigest: string; receiptDigest: string; digest: string };

/**
 * What one admitted run's next command is judged by, kept as the run goes instead of worked out of every command it
 * sent (t1131 finding 10): `open` holds the commands that do not let another be claimed (pending, unknown, or committed
 * and not consumed by this admission, or no longer as it was consumed), and a settled one is kept as digests only. A
 * command is judged again when anything stored of it changes (`./change-log.ts`), so what this says is always of now.
 */
export class AutomationStudioCommandRunStanding {
  private readonly open = new Map<string, AutomationStudioCommandFacts>();
  private readonly consumed = new Map<string, Consumed>();

  /** `seen`: the last change of the project's this has been told. */
  constructor(private readonly owner: AutomationStudioCommandConsumptionOwner | undefined, public seen: number) {}

  hasConsumed(commandId: string): boolean {
    return this.consumed.has(commandId);
  }

  /** The command as it stands, where it does not let another be claimed. */
  openFacts(commandId: string): AutomationStudioCommandFacts | undefined {
    return this.open.get(commandId);
  }

  /** The command as storage holds it now; none where the run no longer holds it. Refuses a run that lost a command it consumed: what it sent could be sent again. */
  reread(commandId: string, facts: AutomationStudioCommandFacts | undefined): void {
    if (!facts && this.consumed.has(commandId)) throw new Error("command_ledger.missing_claim");
    if (!facts || facts.record.state === "refused_unsent" || this.standsConsumed(commandId, facts)) this.open.delete(commandId);
    else this.open.set(commandId, facts);
  }

  consume(commandId: string, ticket: object, value: { claim: ClientGatewayCommandClaim; receipt: ClientGatewayCommandReceipt }): void {
    this.consumed.set(commandId, { ticket, claimDigest: Rules.digest(value.claim), receiptDigest: Rules.digest(value.receipt), digest: Rules.digest(value) });
    this.open.delete(commandId);
  }

  /** Refuses a claim while any other command of the run stands open, or its consumption is no longer vouched for. */
  assertLetsClaim(claim: ClientGatewayCommandClaim): void {
    const own = Rules.digest(claim);
    for (const facts of this.open.values()) if (Rules.digest(facts.record.claim) !== own) throw new Error("command_ledger.run_claim_conflict");
    const others = this.consumed.size - (this.consumed.get(claim.binding.commandId)?.claimDigest === own ? 1 : 0);
    if (others > 0 && !this.vouchedFor(own)) throw new Error("command_ledger.run_claim_conflict");
  }

  private vouchedFor(own: string): boolean {
    if (!this.owner) return false;
    if (this.owner.allStand) return this.owner.allStand();
    for (const consumed of this.consumed.values()) {
      if (consumed.claimDigest === own) continue;
      const original = this.owner.resolveConsumed(consumed.ticket);
      if (!original || Rules.digest(original) !== consumed.digest) return false;
    }
    return true;
  }

  private standsConsumed(commandId: string, { record, everUnknown }: AutomationStudioCommandFacts): boolean {
    const consumed = this.consumed.get(commandId);
    return consumed !== undefined && record.state === "committed" && !everUnknown && Rules.digest(record.claim) === consumed.claimDigest && Rules.digest(record.receipt) === consumed.receiptDigest;
  }
}
