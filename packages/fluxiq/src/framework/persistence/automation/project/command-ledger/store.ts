import { ClientGatewayCommandLedgerController as Rules, type ClientGatewayCommandClaim, type ClientGatewayCommandLedgerPort, type ClientGatewayCommandReceipt, type ClientGatewayCommandRecord, type ClientGatewayCommandUnknownReason } from "../../../../../client-gateway/service/command-ledger/index.ts";
import { AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS } from "../administration.ts";
import type { AutomationStudioProjectDatabaseLease, AutomationStudioProjectDatabasePool, AutomationStudioSqlExecutor } from "../database.ts";
import { AutomationStudioProjectUnitOfWork } from "../unit-of-work.ts";
import { AutomationStudioSchemaMigrationRunner } from "../../schema-migrations.ts";
import { automationStudioSchemaMigrationOrder } from "../../migration-order/index.ts";
import { type AutomationStudioCommandRunObservation, type AutomationStudioCommandLedgerMutationProof, type AutomationStudioCommandLedgerOperation, type AutomationStudioCommandConsumptionOwner } from "./contracts.ts";
import { AutomationStudioCommandRunAdmission } from "./admission.ts";
import { AUTOMATION_STUDIO_COMMAND_LEDGER_MIGRATION } from "./migration.ts";
import { assertAutomationStudioCommandHistory, assertAutomationStudioCommandRows } from "./project-history.ts";
import { AutomationStudioCommandRunStanding, type AutomationStudioCommandFacts } from "./run-standing.ts";
import { automationStudioCommandChangesHead, automationStudioCommandRunChanges } from "./change-log.ts";
import { AUTOMATION_STUDIO_COMMAND_RUN_MIGRATION } from "./run-migration.ts";
import { AUTOMATION_STUDIO_COMMAND_UNSENT_MIGRATION } from "./unsent-migration.ts";
import { ClientGatewayCommandUnsentRefusal as Unsent } from "../../../../../client-gateway/service/command-ledger/index.ts";

type ClaimRow = { command_id: string; claim_json: string; proof_digest: string; claimed_at_ms: number };
type ReceiptRow = { command_id: string; receipt_json: string; proof_digest: string; committed_at_ms: number };
type UnknownRow = { command_id: string; reason: ClientGatewayCommandUnknownReason; proof_digest: string };
type UnsentRow = { command_id: string; code: string; refused_at_ms: number; proof_digest: string };
/** Receipt-only project storage; closed run admission is not wired to Flow execution. */
export class AutomationStudioProjectCommandLedgerStore implements ClientGatewayCommandLedgerPort {
  private readonly admissions = new WeakMap<AutomationStudioCommandRunAdmission, { runId: string; first: ClientGatewayCommandClaim | null; owner?: AutomationStudioCommandConsumptionOwner; standing: AutomationStudioCommandRunStanding }>();
  private readonly pipelines = new Set<Promise<unknown>>();
  private closed = false;
  private closing?: Promise<void>;
  /** Commands this store settled as refused before sending: a run's first command may be passed over only for one of these, confirmed again from storage. */
  private readonly refusedUnsent = new Set<string>();
  /** Set once the project's whole command history was read and held together, by the first run this store admitted or read. */
  private historyHeld = false;
  private constructor(private readonly lease: AutomationStudioProjectDatabaseLease, private readonly unitOfWork: AutomationStudioProjectUnitOfWork) {}
  static async open(input: { pool: AutomationStudioProjectDatabasePool; projectId: string }): Promise<AutomationStudioProjectCommandLedgerStore> {
    const lease = await input.pool.acquire(input.projectId);
    let unitOfWork: AutomationStudioProjectUnitOfWork | undefined;
    try {
      await new AutomationStudioSchemaMigrationRunner({ database: lease.database, migrations: automationStudioSchemaMigrationOrder(AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS, [AUTOMATION_STUDIO_COMMAND_LEDGER_MIGRATION, AUTOMATION_STUDIO_COMMAND_UNSENT_MIGRATION, AUTOMATION_STUDIO_COMMAND_RUN_MIGRATION]) }).migrate();
      unitOfWork = await AutomationStudioProjectUnitOfWork.open(input);
      return new AutomationStudioProjectCommandLedgerStore(lease, unitOfWork);
    } catch (error) { await unitOfWork?.close(); await lease.release(); throw error; }
  }
  close(): Promise<void> {
    this.closed = true;
    this.closing ??= (async () => { await Promise.allSettled([...this.pipelines]); const errors: unknown[] = []; try { await this.unitOfWork.close(); } catch (error) { errors.push(error); } try { await this.lease.release(); } catch (error) { errors.push(error); } if (errors.length) throw new AggregateError(errors, "command_ledger.close_failed"); })();
    return this.closing;
  }
  readRun(runId: string): Promise<AutomationStudioCommandRunObservation> {
    this.runId(runId);
    return this.pipeline(() => this.lease.database.readTransaction(sql => this.scanRun(sql, runId)));
  }
  openRunAdmission(runId: string, owner?: AutomationStudioCommandConsumptionOwner): Promise<AutomationStudioCommandRunAdmission> {
    this.runId(runId);
    if (owner !== undefined && (!owner || typeof owner.resolveConsumed !== "function")) throw new Error("command_ledger.invalid_consumption_owner");
    return this.pipeline(async () => {
      // A snapshot, which holds no writer out while the whole history is read: a claim is judged again in its own transaction.
      const { observed, seen } = await this.lease.database.readTransaction(async sql => ({ observed: await this.scanRun(sql, runId), seen: await automationStudioCommandChangesHead(sql) }));
      if (observed.records.length) throw new Error("command_ledger.prior_run_claim");
      if (this.closed) throw new Error("command_ledger.closed");
      const admission = AutomationStudioCommandRunAdmission.create(); this.admissions.set(admission, { runId, first: null, ...(owner ? { owner } : {}), standing: new AutomationStudioCommandRunStanding(owner, seen) }); return admission;
    });
  }
  claimForRun(input: ClientGatewayCommandClaim, admission: AutomationStudioCommandRunAdmission): Promise<{ sendAllowed: boolean; record: ClientGatewayCommandRecord }> {
    const claim = this.prepare(input), registered = this.admissions.get(admission);
    if (!registered || claim.binding.runId !== registered.runId) throw new Error("command_ledger.foreign_admission");
    // A different command after the first is refused at once, before the admission changes, unless the first was
    // consumed, or settled here as never sent; that settlement is confirmed from storage in the claim's own transaction.
    const previous = registered.first;
    const passesOver = previous !== null && Rules.digest(previous) !== Rules.digest(claim) && (!registered.owner || !registered.standing.hasConsumed(previous.binding.commandId));
    if (passesOver && !this.refusedUnsent.has(previous.binding.commandId)) throw new Error("command_ledger.first_command_only");
    registered.first = this.freeze(structuredClone(claim));
    return this.pipeline(() => this.claimStored(claim, async sql => {
      await this.readChanged(sql, registered.runId, registered.standing);
      if (passesOver && (await this.readChecked(previous, sql))?.state !== "refused_unsent") {
        registered.first = previous;
        throw new Error("command_ledger.first_command_only");
      }
      registered.standing.assertLetsClaim(claim);
    }));
  }
  consumeForRun(admission: AutomationStudioCommandRunAdmission, ticket: object): Promise<void> {
    const registered = this.admissions.get(admission), resolved = registered?.owner?.resolveConsumed(ticket);
    if (!registered || !resolved) throw new Error("command_ledger.foreign_consumption");
    const value = this.freeze(structuredClone(resolved)), claim = this.prepare(value.claim); Rules.validateReceipt(claim, value.receipt);
    if (claim.binding.runId !== registered.runId || !registered.first || Rules.digest(registered.first) !== Rules.digest(claim) || registered.standing.hasConsumed(claim.binding.commandId)) throw new Error("command_ledger.consumption_conflict");
    return this.pipeline(() => this.lease.database.transaction(async sql => {
      await this.readChanged(sql, registered.runId, registered.standing);
      const facts = registered.standing.openFacts(claim.binding.commandId);
      if (!facts || facts.everUnknown || facts.record.state !== "committed" || Rules.digest(facts.record.claim) !== Rules.digest(claim) || Rules.digest(facts.record.receipt) !== Rules.digest(value.receipt)) throw new Error("command_ledger.unavailable_consumption");
      const still = registered.owner!.resolveConsumed(ticket);
      if (this.closed || !still || Rules.digest(still) !== Rules.digest(value) || registered.standing.hasConsumed(claim.binding.commandId)) throw new Error("command_ledger.consumption_conflict");
      registered.standing.consume(claim.binding.commandId, ticket, value);
    }));
  }
  async claim(input: ClientGatewayCommandClaim): Promise<{ sendAllowed: boolean; record: ClientGatewayCommandRecord }> { const claim = this.prepare(input); return await this.pipeline(() => this.claimStored(claim)); }
  private async claimStored(input: ClientGatewayCommandClaim, validateAdmission?: (sql: AutomationStudioSqlExecutor) => Promise<void>): Promise<{ sendAllowed: boolean; record: ClientGatewayCommandRecord }> {
    const claim = this.prepare(input), commandId = claim.binding.commandId;
    const outcome = await this.unitOfWork.runIdempotent({ ...this.mutation(claim, "claim", claim), ...(validateAdmission ? { validateAdmission } : {}) }, async context => {
      const claimedAt = context.changedAt, proofDigest = Rules.digest({ claim, claimedAt });
      await context.sql.run("insert into gateway_command_claims(command_id,run_id,claim_json,proof_digest,claimed_at_ms) values(?,?,?,?,?)", [commandId, claim.binding.runId, JSON.stringify(claim), proofDigest, claimedAt]);
      return { commandId, operation: "claim" as const, proofDigest };
    });
    const record = await this.required(claim);
    await this.verifyReturned(claim, "claim", outcome.response);
    return { sendAllowed: !outcome.replayed && record.state === "pending", record };
  }
  async commitReceipt(input: ClientGatewayCommandClaim, inputReceipt: ClientGatewayCommandReceipt): Promise<ClientGatewayCommandRecord> { const claim = this.prepare(input), receipt = structuredClone(inputReceipt); return await this.pipeline(() => this.commitStored(claim, receipt)); }
  private async commitStored(input: ClientGatewayCommandClaim, inputReceipt: ClientGatewayCommandReceipt): Promise<ClientGatewayCommandRecord> {
    const claim = this.prepare(input), receipt = structuredClone(inputReceipt);
    Rules.validateReceipt(claim, receipt);
    const outcome = await this.unitOfWork.runIdempotent(this.mutation(claim, "receipt", { claim, receipt }), async context => {
      const current = await this.readChecked(claim, context.sql);
      if (!current) throw new Error("command_ledger.missing_claim");
      if (current.state === "refused_unsent") throw new Error("command_ledger.unsent_terminal");
      const committedAt = context.changedAt, proofDigest = Rules.digest({ claim, receipt, committedAt });
      Rules.validateRecord(claim, { ...current, state: "committed", receipt, committedAt, unknownReason: null });
      await context.sql.run("insert into gateway_command_receipts(command_id,receipt_json,proof_digest,committed_at_ms) values(?,?,?,?)", [claim.binding.commandId, JSON.stringify(receipt), proofDigest, committedAt]);
      return { commandId: claim.binding.commandId, operation: "receipt" as const, proofDigest };
    });
    const record = await this.required(claim);
    if (Rules.digest(record.receipt) !== Rules.digest(receipt)) throw new Error("command_ledger.receipt_conflict");
    await this.verifyReturned(claim, "receipt", outcome.response);
    return record;
  }
  async markUnknown(input: ClientGatewayCommandClaim, reason: ClientGatewayCommandUnknownReason): Promise<ClientGatewayCommandRecord> { const claim = this.prepare(input); return await this.pipeline(() => this.unknownStored(claim, reason)); }
  private async unknownStored(input: ClientGatewayCommandClaim, reason: ClientGatewayCommandUnknownReason): Promise<ClientGatewayCommandRecord> {
    const claim = this.prepare(input);
    if (!Rules.unknownReason(reason)) throw new Error("command_ledger.invalid_unknown_reason");
    // A committed receipt always wins; never downgrade or overwrite it on timeout/cancel.
    const before = await this.required(claim);
    if (before.state === "committed") return before;
    if (before.state === "refused_unsent") throw new Error("command_ledger.unsent_terminal");
    const outcome = await this.unitOfWork.runIdempotent(this.mutation(claim, "unknown", { claim, reason }), async context => {
      const current = await this.readChecked(claim, context.sql);
      if (!current) throw new Error("command_ledger.missing_claim");
      if (current.state === "refused_unsent") throw new Error("command_ledger.unsent_terminal");
      const proofDigest = Rules.digest({ claim, reason });
      await context.sql.run("insert into gateway_command_unknowns(command_id,reason,proof_digest) values(?,?,?)", [claim.binding.commandId, reason, proofDigest]);
      return { commandId: claim.binding.commandId, operation: "unknown" as const, proofDigest };
    });
    const record = await this.required(claim);
    await this.verifyReturned(claim, "unknown", outcome.response);
    return record;
  }
  refuseUnsent(input: ClientGatewayCommandClaim, proof: Unsent): Promise<ClientGatewayCommandRecord> {
    const claim = this.prepare(input), refusal = Unsent.read(proof, claim);
    return this.pipeline(async () => {
      const before = await this.required(claim);
      if (before.state === "refused_unsent") {
        if (Rules.digest(before.refusal) !== Rules.digest(refusal)) throw new Error("command_ledger.unsent_conflict");
        this.refusedUnsent.add(claim.binding.commandId);
        return before;
      }
      if (before.state !== "pending") throw new Error("command_ledger.unsent_conflict");
      const outcome = await this.unitOfWork.runIdempotent(this.mutation(claim, "unsent_refusal", { claim, refusal }), async context => {
        const current = await this.readChecked(claim, context.sql);
        if (!current || current.state !== "pending") throw new Error("command_ledger.unsent_conflict");
        Unsent.read(proof, claim);
        const proofDigest = Rules.digest({ claim, refusal });
        await context.sql.run("insert into gateway_command_unsent_refusals(command_id,code,refused_at_ms,proof_digest) values(?,?,?,?)", [claim.binding.commandId, refusal.code, refusal.refusedAt, proofDigest]);
        return { commandId: claim.binding.commandId, operation: "unsent_refusal" as const, proofDigest };
      });
      const record = await this.required(claim);
      if (record.state !== "refused_unsent" || Rules.digest(record.refusal) !== Rules.digest(refusal)) throw new Error("command_ledger.unsent_conflict");
      await this.verifyReturned(claim, "unsent_refusal", outcome.response);
      this.refusedUnsent.add(claim.binding.commandId);
      return record;
    });
  }
  read(input: ClientGatewayCommandClaim): Promise<ClientGatewayCommandRecord | null> {
    const claim = this.prepare(input);
    return this.pipeline(() => this.lease.database.transaction(sql => this.readChecked(claim, sql)));
  }
  private prepare(input: ClientGatewayCommandClaim): ClientGatewayCommandClaim {
    Rules.validateClaim(input);
    if (input.binding.projectId !== this.lease.projectId) throw new Error("command_ledger.project_conflict");
    return structuredClone(input);
  }
  private mutation(claim: ClientGatewayCommandClaim, operation: AutomationStudioCommandLedgerOperation, request: unknown) {
    return { mutationId: `${claim.binding.commandId}.${operation}`, operationKind: `gateway_command.${operation}`, ownerKind: "gateway_command", ownerId: claim.binding.commandId, requestDigest: Rules.digest(request) };
  }
  private async required(claim: ClientGatewayCommandClaim): Promise<ClientGatewayCommandRecord> {
    const record = await this.lease.database.transaction(sql => this.readChecked(claim, sql)); if (!record) throw new Error("command_ledger.missing_claim"); return record;
  }
  private async verifyReturned(claim: ClientGatewayCommandClaim, operation: AutomationStudioCommandLedgerOperation, response: AutomationStudioCommandLedgerMutationProof): Promise<void> {
    const record = await this.unitOfWork.getMutation(`${claim.binding.commandId}.${operation}`);
    if (!record || record.responseJson === null || Rules.digest(JSON.parse(record.responseJson)) !== Rules.digest(response)) throw new Error("command_ledger.mutation_result_conflict");
    // readChecked validates the historical row's original request, owner, operation and proof, independently of this response.
    await this.required(claim);
  }
  private async readChecked(claim: ClientGatewayCommandClaim, sql: AutomationStudioSqlExecutor): Promise<ClientGatewayCommandRecord | null> {
    const commandId = claim.binding.commandId, row = await sql.get<ClaimRow>("select * from gateway_command_claims where command_id=?", [commandId]);
    if (!row) { await this.verifyAbsent(sql, commandId, "claim"); return null; }
    const original = this.decode<ClientGatewayCommandClaim>(row.claim_json); Rules.validateClaim(original);
    if (Rules.digest(original) !== Rules.digest(claim)) throw new Error("command_ledger.claim_conflict");
    const claimProof = Rules.digest({ claim: original, claimedAt: row.claimed_at_ms });
    if (row.command_id !== commandId || row.proof_digest !== claimProof) throw new Error("command_ledger.corrupt_claim");
    await this.verifyMutation(sql, claim, "claim", original, claimProof);
    const ack = await sql.get<ReceiptRow>("select * from gateway_command_receipts where command_id=?", [commandId]);
    const unknown = await sql.get<UnknownRow>("select * from gateway_command_unknowns where command_id=?", [commandId]);
    const unsent = await sql.get<UnsentRow>("select * from gateway_command_unsent_refusals where command_id=?", [commandId]);
    if (!ack) await this.verifyAbsent(sql, commandId, "receipt");
    if (!unknown) await this.verifyAbsent(sql, commandId, "unknown");
    if (!unsent) await this.verifyAbsent(sql, commandId, "unsent_refusal");
    const refusal = unsent ? { code: unsent.code, refusedAt: unsent.refused_at_ms } : undefined;
    if (unsent) {
      if (ack || unknown || unsent.command_id !== commandId || !Unsent.validCode(unsent.code) || unsent.proof_digest !== Rules.digest({ claim, refusal })) throw new Error("command_ledger.corrupt_unsent_refusal");
      await this.verifyMutation(sql, claim, "unsent_refusal", { claim, refusal }, unsent.proof_digest);
    }
    let receipt: ClientGatewayCommandReceipt | null = null;
    if (ack) {
      receipt = this.decode<ClientGatewayCommandReceipt>(ack.receipt_json); Rules.validateReceipt(claim, receipt);
      const proof = Rules.digest({ claim, receipt, committedAt: ack.committed_at_ms });
      if (ack.command_id !== commandId || ack.proof_digest !== proof) throw new Error("command_ledger.corrupt_receipt");
      await this.verifyMutation(sql, claim, "receipt", { claim, receipt }, proof);
    }
    if (unknown) {
      if (!Rules.unknownReason(unknown.reason) || unknown.command_id !== commandId || unknown.proof_digest !== Rules.digest({ claim, reason: unknown.reason })) throw new Error("command_ledger.corrupt_unknown");
      await this.verifyMutation(sql, claim, "unknown", { claim, reason: unknown.reason }, unknown.proof_digest);
    }
    const record: ClientGatewayCommandRecord = { claim: original, claimedAt: row.claimed_at_ms, state: unsent ? "refused_unsent" : ack ? "committed" : unknown ? "unknown" : "pending", receipt, committedAt: ack?.committed_at_ms ?? null, unknownReason: ack ? null : unknown?.reason ?? null, ...(refusal ? { refusal } : {}) };
    Rules.validateRecord(claim, record);
    return record;
  }
  private async verifyMutation(sql: AutomationStudioSqlExecutor, claim: ClientGatewayCommandClaim, operation: AutomationStudioCommandLedgerOperation, request: unknown, proofDigest: string): Promise<void> {
    const expected = this.mutation(claim, operation, request);
    const row = await sql.get<{ owner_kind: string; owner_id: string; operation_kind: string; request_digest: string; status: string; response_json: string | null }>("select * from mutation_records where mutation_id=?", [expected.mutationId]);
    const response = row?.response_json ? this.decode<AutomationStudioCommandLedgerMutationProof>(row.response_json) : null;
    if (!row || row.owner_kind !== expected.ownerKind || row.owner_id !== expected.ownerId || row.operation_kind !== expected.operationKind || row.request_digest !== expected.requestDigest || row.status !== "committed" || !response || Rules.digest(response) !== Rules.digest({ commandId: claim.binding.commandId, operation, proofDigest })) throw new Error("command_ledger.corrupt_mutation_join");
  }
  private async verifyAbsent(sql: AutomationStudioSqlExecutor, commandId: string, operation: AutomationStudioCommandLedgerOperation): Promise<void> {
    const row = await sql.get<{ status: string }>("select status from mutation_records where mutation_id=?", [`${commandId}.${operation}`]);
    if (row?.status === "committed") throw new Error("command_ledger.missing_historical_join");
  }
  private decode<T>(json: string): T { if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > 8192) throw new Error("command_ledger.invalid_record_size"); return JSON.parse(json) as T; }
  private runId(value: string): void { for (const id of [value, this.lease.projectId]) if (typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(id)) throw new Error("command_ledger.invalid_run_id"); }
  private pipeline<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closed) throw new Error("command_ledger.closed");
    const promise = operation(); this.pipelines.add(promise);
    void promise.finally(() => this.pipelines.delete(promise)).catch(/* best-effort: caller owns the original pipeline rejection */ () => undefined);
    return promise;
  }
  private freeze<T>(value: T): T { if (value && typeof value === "object") { for (const nested of Object.values(value)) this.freeze(nested); Object.freeze(value); } return value; }
  /**
   * Brings what the run is judged by up to what storage holds now: each of its commands whose rows changed since it was
   * last asked, read and held together again, and then the rows Core could not have written, of any run. What a command
   * costs so never depends on how many the run sent before it, and anything another process changed or took away of one
   * is still refused before the next claim.
   */
  private async readChanged(sql: AutomationStudioSqlExecutor, runId: string, standing: AutomationStudioCommandRunStanding): Promise<void> {
    const changes = await automationStudioCommandRunChanges(sql, runId, standing.seen);
    for (const { commandId } of changes) {
      const row = await sql.get<{ claim_json: string }>("select claim_json from gateway_command_claims where command_id = ? and filed_run_id = ?", [commandId, runId]);
      standing.reread(commandId, row ? await this.facts(sql, runId, commandId, row.claim_json) : undefined);
    }
    await this.assertHistory(sql);
    // Only once all of it held: a refusal is given again for as long as what it was given for stands.
    standing.seen = changes.at(-1)?.change ?? standing.seen;
  }
  private async facts(sql: AutomationStudioSqlExecutor, runId: string, commandId: string, claimJson: string): Promise<AutomationStudioCommandFacts> {
    const claim = this.decode<ClientGatewayCommandClaim>(claimJson);
    this.prepare(claim);
    if (commandId !== claim.binding.commandId || claim.binding.runId !== runId) throw new Error("command_ledger.corrupt_claim_key");
    const record = await this.readChecked(claim, sql);
    if (!record) throw new Error("command_ledger.missing_claim");
    const unknown = await sql.get("select command_id from gateway_command_unknowns where command_id = ?", [commandId]);
    return { record: this.freeze(record), everUnknown: unknown !== undefined };
  }
  private async assertHistory(sql: AutomationStudioSqlExecutor): Promise<void> {
    if (this.historyHeld) await assertAutomationStudioCommandRows(sql, this.lease.projectId);
    else await assertAutomationStudioCommandHistory(sql, this.lease.projectId);
    this.historyHeld = true;
  }
  /**
   * The run's own claims, each read with everything stored of it, in a project whose history holds together. The whole
   * history is read once by a store; what another process writes after that is still noticed before every claim
   * (`readChanged`): a row Core could not have written, of any run, and anything changed or lost of this run's own.
   */
  private async scanRun(sql: AutomationStudioSqlExecutor, runId: string): Promise<AutomationStudioCommandRunObservation> {
    const rows = await sql.all<{ command_id: string; claim_json: string }>("select command_id, claim_json from gateway_command_claims where filed_run_id = ? order by command_id", [runId]);
    const facts: AutomationStudioCommandFacts[] = [];
    for (const row of rows) facts.push(await this.facts(sql, runId, row.command_id, row.claim_json));
    await this.assertHistory(sql);
    return Object.freeze({ projectId: this.lease.projectId, runId, records: Object.freeze(facts.map(({ record }) => record)), historicalUnknownCommandIds: Object.freeze(facts.filter(({ everUnknown }) => everUnknown).map(({ record }) => record.claim.binding.commandId)) });
  }
}
