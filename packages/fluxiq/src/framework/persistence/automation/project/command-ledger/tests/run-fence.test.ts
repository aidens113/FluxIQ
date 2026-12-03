// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ClientGatewayCommandLedgerController as Rules, type ClientGatewayCommandClaim } from "../../../../../../client-gateway/service/command-ledger/index.ts";
import { AutomationStudioProjectDatabasePool } from "../../database.ts";
import { AutomationStudioProjectCommandLedgerStore as Store, AutomationStudioCommandRunAdmission } from "../index.ts";

function claim(invocationId: string, runId = "run.1"): ClientGatewayCommandClaim {
  const owner = { projectId: "project.1", runId, flowId: "flow.1", invocationId, attemptId: "node.attempt.1", effectOrdinal: 0 };
  return { binding: { schemaVersion: "gateway_command.v1", ...owner, commandId: Rules.commandId(owner), clientId: "client.1", sessionId: "session.1" }, requestDigest: Rules.digest({ items: ["synthetic"] }) };
}
async function fixture(operation: (first: Store, second: Store, pool: AutomationStudioProjectDatabasePool) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), "gateway-run-fence-")), pool = new AutomationStudioProjectDatabasePool({ rootDir: root }), otherPool = new AutomationStudioProjectDatabasePool({ rootDir: root });
  const first = await Store.open({ pool, projectId: "project.1" }), second = await Store.open({ pool: otherPool, projectId: "project.1" });
  try { await operation(first, second, pool); } finally { await first.close(); await second.close(); await pool.closeAll(); await otherPool.closeAll(); const owned = path.resolve(root); if (path.dirname(owned) !== path.resolve(os.tmpdir()) || !path.basename(owned).startsWith("gateway-run-fence-")) throw new Error("Refusing nonowned fixture cleanup"); await rm(owned, { recursive: true, force: true }); }
}
describe("closed actual project SQL run admission", () => {
  it("atomic consumed continuation still authorizes only one of two next-command contenders", async () => fixture(async (first, second) => {
    const tickets = new WeakMap<object, { claim: ClientGatewayCommandClaim; receipt: ReturnType<typeof receipt> }>(), owner = { resolveConsumed: (ticket: object) => tickets.get(ticket) ?? null }, admission = await first.openRunAdmission("run.1", owner), competitor = await second.openRunAdmission("run.1", owner), initial = claim("invoke.1");
    await first.claimForRun(initial, admission); const ack = receipt(initial); await first.commitReceipt(initial, ack); const ticket = {}; tickets.set(ticket, { claim: initial, receipt: ack }); await first.consumeForRun(admission, ticket);
    const sends: string[] = [], send = async (store: Store, cap: AutomationStudioCommandRunAdmission, id: string) => { const result = await store.claimForRun(claim(id), cap); if (result.sendAllowed) sends.push(id); };
    const outcomes = await Promise.allSettled([send(first, admission, "invoke.2"), send(second, competitor, "invoke.3")]); expect(sends).toEqual(["invoke.2"]); expect(outcomes.filter(result => result.status === "rejected")).toHaveLength(1);
  }));
  it("allows continuation only for private consumed ticket and revalidates every historical join in its claim transaction", async () => fixture(async (first, second, pool) => {
    const tickets = new WeakMap<object, { claim: ClientGatewayCommandClaim; receipt: ReturnType<typeof receipt> }>(), owner = { resolveConsumed: (ticket: object) => tickets.get(ticket) ?? null }, admission = await first.openRunAdmission("run.1", owner), input = claim("invoke.1");
    await first.claimForRun(input, admission); const ack = receipt(input); await first.commitReceipt(input, ack);
    expect(() => first.consumeForRun(admission, { claim: input, receipt: ack })).toThrow("foreign_consumption"); expect(() => first.claimForRun(claim("invoke.2"), admission)).toThrow("first_command_only");
    const ticket = Object.freeze({}); tickets.set(ticket, { claim: input, receipt: ack }); await first.consumeForRun(admission, ticket);
    expect((await first.claimForRun(claim("invoke.2"), admission)).sendAllowed).toBe(true); await expect(second.openRunAdmission("run.1", owner)).rejects.toThrow("prior_run_claim");
    const lease = await pool.acquire("project.1"); try { await lease.database.run("update mutation_records set owner_id='borrowed.owner' where mutation_id=?", [`${input.binding.commandId}.receipt`]); } finally { await lease.release(); }
    await expect(first.claimForRun(claim("invoke.2"), admission)).rejects.toThrow("corrupt_mutation_join");
  }));
  it.each(["unknown", "borrowed_receipt", "revoked_ticket"])("%s cannot authorize continuation", async kind => fixture(async (first) => {
    const tickets = new WeakMap<object, { claim: ClientGatewayCommandClaim; receipt: ReturnType<typeof receipt> }>(), owner = { resolveConsumed: (ticket: object) => tickets.get(ticket) ?? null }, admission = await first.openRunAdmission("run.1", owner), input = claim("invoke.1"), ticket = Object.freeze({});
    await first.claimForRun(input, admission); if (kind === "unknown") await first.markUnknown(input, "send_uncertain"); const ack = receipt(input); await first.commitReceipt(input, ack);
    tickets.set(ticket, { claim: input, receipt: kind === "borrowed_receipt" ? { ...ack, resultDigest: Rules.digest({ borrowed: true }) } : ack });
    if (kind === "revoked_ticket") { await first.consumeForRun(admission, ticket); tickets.delete(ticket); await expect(first.claimForRun(claim("invoke.2"), admission)).rejects.toThrow("run_claim_conflict"); }
    else await expect(first.consumeForRun(admission, ticket)).rejects.toThrow("unavailable_consumption");
  }));
  it("allows exactly one competing owner to claim and send a different command in the same run", async () => fixture(async (first, second) => {
    const admissions = await Promise.all([first.openRunAdmission("run.1"), second.openRunAdmission("run.1")]);
    const sends: string[] = [];
    const dispatch = async (store: Store, invocationId: string, admission: AutomationStudioCommandRunAdmission) => { const input = claim(invocationId), claimed = await store.claimForRun(input, admission); if (claimed.sendAllowed) { expect((await store.read(input))?.state).toBe("pending"); sends.push(invocationId); } };
    const results = await Promise.allSettled([dispatch(first, "invoke.1", admissions[0]!), dispatch(second, "invoke.2", admissions[1]!)]);
    expect(sends).toHaveLength(1); expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
  }));

  it("refuses copied/foreign capabilities, conflicting exact first payload/session and a second command after success", async () => fixture(async (first, second) => {
    const admission = await first.openRunAdmission("run.1"), input = claim("invoke.1");
    for (const forged of [JSON.parse(JSON.stringify(admission)), AutomationStudioCommandRunAdmission.create()]) expect(() => first.claimForRun(input, forged)).toThrow("foreign_admission");
    expect(() => second.claimForRun(input, admission)).toThrow("foreign_admission");
    expect((await first.claimForRun(input, admission)).sendAllowed).toBe(true);
    expect(() => first.claimForRun({ ...input, requestDigest: Rules.digest({ items: ["changed"] }) }, admission)).toThrow("first_command_only");
    expect(() => first.claimForRun({ ...input, binding: { ...input.binding, sessionId: "session.2" } }, admission)).toThrow("first_command_only");
    await first.commitReceipt(input, receipt(input));
    expect(() => first.claimForRun(claim("invoke.2"), admission)).toThrow("first_command_only");
    const replay = await first.claimForRun(input, admission); expect(replay.sendAllowed).toBe(false); expect(replay.record.state).toBe("committed");
    await expect(second.openRunAdmission("run.1")).rejects.toThrow("prior_run_claim");
  }));

  it.each(["pending", "unknown", "committed"])("refuses fresh/reconstructed %s run while exposing deeply frozen informational observations", async status => fixture(async (first, second) => {
    const input = claim("invoke.1"), admission = await first.openRunAdmission("run.1"); await first.claimForRun(input, admission);
    if (status === "unknown") await first.markUnknown(input, "send_uncertain");
    if (status === "committed") { await first.markUnknown(input, "send_uncertain"); await first.commitReceipt(input, receipt(input)); }
    const observed = await second.readRun("run.1"); expect(observed.records[0]?.state).toBe(status); expect(Object.isFrozen(observed)).toBe(true); expect(Object.isFrozen(observed.records[0]?.claim.binding)).toBe(true);
    expect(observed.historicalUnknownCommandIds).toEqual(status === "pending" ? [] : [input.binding.commandId]);
    await expect(second.openRunAdmission("run.1")).rejects.toThrow("prior_run_claim");
    await second.openRunAdmission("other.run");
  }));

  it("validates complete original durable joins even on exact first replay", async () => fixture(async (first, _second, pool) => {
    const input = claim("invoke.1"), admission = await first.openRunAdmission("run.1"); await first.claimForRun(input, admission);
    const lease = await pool.acquire("project.1"); try { await lease.database.run("update mutation_records set owner_id='foreign.owner' where mutation_id=?", [`${input.binding.commandId}.claim`]); } finally { await lease.release(); }
    await expect(first.claimForRun(input, admission)).rejects.toThrow("corrupt_mutation_join");
  }));

  it.each(["receipt", "unknown", "mutation"])("refuses orphan %s inventory with no claims", async orphan => fixture(async (first, _second, pool) => {
    const lease = await pool.acquire("project.1"); try {
      await lease.database.run("pragma foreign_keys=off");
      if (orphan === "receipt") await lease.database.run("insert into gateway_command_receipts values('orphan','{}','bad',1)");
      if (orphan === "unknown") await lease.database.run("insert into gateway_command_unknowns values('orphan','send_uncertain','bad')");
      if (orphan === "mutation") { const input = claim("invoke.1"); await lease.database.run("insert into mutation_records(mutation_id,operation_kind,owner_kind,owner_id,request_digest,status,response_json,created_at_ms,updated_at_ms) values(?,'gateway_command.claim','gateway_command',?,?,'committed','{}',1,1)", [`${input.binding.commandId}.claim`, input.binding.commandId, input.requestDigest]); }
    } finally { await lease.release(); }
    await expect(first.openRunAdmission("run.1")).rejects.toThrow(/orphan/);
  }));

  it("refuses malformed/foreign project history before selecting a different clean run", async () => fixture(async (first, _second, pool) => {
    const input = claim("invoke.1"); await first.claim(input);
    const lease = await pool.acquire("project.1"); try { const foreign = { ...input, binding: { ...input.binding, projectId: "project.foreign" } }; await lease.database.run("update gateway_command_claims set claim_json=?", [JSON.stringify(foreign)]); } finally { await lease.release(); }
    await expect(first.openRunAdmission("other.run")).rejects.toThrow();
  }));

  it("claims, continues and still refuses a second claim in a project past the 4,096 claims and 16,384 mutations it once stopped at", async () => fixture(async (first, second, pool) => {
    const tickets = new WeakMap<object, { claim: ClientGatewayCommandClaim; receipt: ReturnType<typeof receipt> }>(), owner = { resolveConsumed: (ticket: object) => tickets.get(ticket) ?? null };
    await history(pool, 4_200);
    const admission = await first.openRunAdmission("run.1", owner), competitor = await second.openRunAdmission("run.1", owner), initial = claim("invoke.1");
    expect((await first.claimForRun(initial, admission)).sendAllowed).toBe(true);
    // The duplicate protections, with every other run's rows in the table.
    expect((await first.claimForRun(initial, admission)).sendAllowed).toBe(false);
    await expect(second.claimForRun(claim("invoke.3"), competitor)).rejects.toThrow("run_claim_conflict");
    await expect(second.openRunAdmission("run.1", owner)).rejects.toThrow("prior_run_claim");
    const ack = receipt(initial);
    await first.commitReceipt(initial, ack);
    const ticket = {};
    tickets.set(ticket, { claim: initial, receipt: ack });
    await first.consumeForRun(admission, ticket);
    expect((await first.claimForRun(claim("invoke.2"), admission)).sendAllowed).toBe(true);
    const observed = await second.readRun("run.1");
    expect(observed.records.map((record) => record.claim.binding.commandId).sort()).toEqual([claim("invoke.1"), claim("invoke.2")].map((each) => each.binding.commandId).sort());
    expect((await second.readRun("other.0")).records).toHaveLength(100);
  }), 240_000);

  it("still holds a run to the claim it made before claims were filed by run", async () => fixture(async (first, second, pool) => {
    const admission = await first.openRunAdmission("run.1");
    await first.claimForRun(claim("invoke.1"), admission);
    const lease = await pool.acquire("project.1");
    try {
      for (const sql of ["drop index gateway_command_claims_run_idx", "drop index gateway_command_claims_misfiled_idx", "alter table gateway_command_claims drop column run_id", "delete from automation_schema_migrations where migration_id = '0045_gateway_command_runs_v1'"]) await lease.database.run(sql);
    } finally { await lease.release(); }
    const reopened = await Store.open({ pool, projectId: "project.1" });
    try {
      await expect(reopened.openRunAdmission("run.1")).rejects.toThrow("prior_run_claim");
      expect((await reopened.readRun("run.1")).records).toHaveLength(1);
      await reopened.openRunAdmission("run.2");
    } finally { await reopened.close(); }
    await expect(second.readRun("run.2")).resolves.toMatchObject({ records: [] });
  }), 120_000);

  it.each([
    ["moved to another run in its record", "update gateway_command_claims set claim_json = replace(claim_json, '\"run.1\"', '\"run.2\"')"],
    ["moved to another run in its column", "update gateway_command_claims set run_id = 'run.2'"],
    ["keyed by another command", "update gateway_command_claims set command_id = 'command.other'"],
    ["no longer readable", "update gateway_command_claims set claim_json = '{'"],
    ["longer than a claim can be", "update gateway_command_claims set claim_json = json_set(claim_json, '$.padding', printf('%.9000c', 'x'))"]
  ])("finds the run's claim that is %s, whichever run asks, past every other run's claims", async (_what, corrupt) => fixture(async (first, second, pool) => {
    await history(pool, 4_200);
    const admission = await first.openRunAdmission("run.1");
    await first.claimForRun(claim("invoke.1"), admission);
    const lease = await pool.acquire("project.1");
    try {
      await lease.database.run("pragma foreign_keys=off");
      await lease.database.run(`${corrupt} where run_id = 'run.1'`);
    } finally { await lease.release(); }
    for (const runId of ["run.1", "run.2", "run.3"]) await expect(second.openRunAdmission(runId)).rejects.toThrow(/command_ledger\.|JSON/u);
  }), 120_000);

  it("finds the run's lost claim by what is left of it, past every other run's claims", async () => fixture(async (first, second, pool) => {
    await history(pool, 4_200);
    const admission = await first.openRunAdmission("run.1");
    await first.claimForRun(claim("invoke.1"), admission);
    const lease = await pool.acquire("project.1");
    try { await lease.database.run("delete from gateway_command_claims where run_id = 'run.1'"); } finally { await lease.release(); }
    await expect(second.openRunAdmission("run.1")).rejects.toThrow("orphan_mutation");
  }), 120_000);

  it.each([
    ["an owner kind", "owner_kind = 'other'"], ["an owner", "owner_id = 'command.other'"], ["an operation", "operation_kind = 'gateway_command.receipt'"],
    ["a digest", "request_digest = 'sha256:short'"], ["a digest in capitals", "request_digest = upper(request_digest)"], ["a digest that runs on", "request_digest = request_digest || char(0)"],
    ["an id", "mutation_id = 'command.x.claim'"], ["an id that runs on", "mutation_id = mutation_id || char(0)"], ["a status", "status = 'failed'"]
  ])("refuses any run while another run's mutation holds %s Core never wrote", async (_what, set) => fixture(async (first, _second, pool) => {
    await first.claim(claim("invoke.1", "run.9"));
    const lease = await pool.acquire("project.1");
    try { await lease.database.run(`update mutation_records set ${set} where owner_kind = 'gateway_command'`); } finally { await lease.release(); }
    await expect(first.openRunAdmission("run.1")).rejects.toThrow(/command_ledger\.(invalid_mutation_inventory|invalid_mutation_status|orphan_mutation)/u);
  }));

  it("immediately invalidates admission on close and waits an owned in-flight claim before releasing storage", async () => fixture(async (first, _second, pool) => {
    const input = claim("invoke.1"), admission = await first.openRunAdmission("run.1"), lease = await pool.acquire("project.1");
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; });
    const original = lease.database.transaction.bind(lease.database), spy = vi.spyOn(lease.database, "transaction").mockImplementation(async operation => { entered(); await held; return original(operation); });
    const pending = first.claimForRun(input, admission); await started; let closed = false; const closing = first.close().then(() => { closed = true; });
    expect(() => first.claimForRun(input, admission)).toThrow("closed"); await Promise.resolve(); expect(closed).toBe(false); release();
    try { expect((await pending).sendAllowed).toBe(true); await closing; } finally { spy.mockRestore(); await lease.release(); }
  }));
});

function receipt(input: ClientGatewayCommandClaim) { return { schemaVersion: "gateway_command_receipt.v1" as const, commandId: input.binding.commandId, requestDigest: input.requestDigest, clientId: input.binding.clientId, sessionId: input.binding.sessionId, status: "succeeded" as const, receivedAt: Date.now(), resultDigest: Rules.digest({ result: "synthetic" }), redaction: "receipt_only" as const }; }

/** `count` settled claims of other runs, 100 a run, each with its receipt and the two mutations that wrote them; each table written by one statement. */
async function history(pool: AutomationStudioProjectDatabasePool, count: number): Promise<void> {
  const claims: unknown[][] = [], receipts: unknown[][] = [], mutations: unknown[][] = [];
  for (let index = 0; index < count; index += 1) {
    const input = claim(`invoke.${index}`, `other.${Math.floor(index / 100)}`), commandId = input.binding.commandId, ack = { ...receipt(input), receivedAt: 1 };
    const claimProof = Rules.digest({ claim: input, claimedAt: 1 }), receiptProof = Rules.digest({ claim: input, receipt: ack, committedAt: 2 });
    claims.push([commandId, input.binding.runId, JSON.stringify(input), claimProof]);
    receipts.push([commandId, JSON.stringify(ack), receiptProof]);
    for (const [operation, request, proofDigest] of [["claim", input, claimProof], ["receipt", { claim: input, receipt: ack }, receiptProof]] as const) {
      mutations.push([`${commandId}.${operation}`, `gateway_command.${operation}`, commandId, Rules.digest(request), JSON.stringify({ commandId, operation, proofDigest })]);
    }
  }
  const column = (at: number): string => `json_extract(value, '$[${at}]')`;
  const lease = await pool.acquire("project.1");
  try {
    await lease.database.run(`insert into gateway_command_claims(command_id,run_id,claim_json,proof_digest,claimed_at_ms) select ${column(0)}, ${column(1)}, ${column(2)}, ${column(3)}, 1 from json_each(?)`, [JSON.stringify(claims)]);
    await lease.database.run(`insert into gateway_command_receipts(command_id,receipt_json,proof_digest,committed_at_ms) select ${column(0)}, ${column(1)}, ${column(2)}, 2 from json_each(?)`, [JSON.stringify(receipts)]);
    await lease.database.run(`insert into mutation_records(mutation_id,operation_kind,owner_kind,owner_id,request_digest,status,response_json,created_at_ms,updated_at_ms) select ${column(0)}, ${column(1)}, 'gateway_command', ${column(2)}, ${column(3)}, 'committed', ${column(4)}, 1, 1 from json_each(?)`, [JSON.stringify(mutations)]);
  } finally { await lease.release(); }
}
