// @fluxiq-test-group real-sql
// t1131 finding 10: what a run's claim and consumption cost does not depend on how many commands the run has sent, and
// every protection still looks at all of them.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ClientGatewayCommandClaim, ClientGatewayCommandReceipt } from "../../../../../../client-gateway/service/command-ledger/index.ts";
import { AutomationStudioProjectDatabasePool, type AutomationStudioSqlExecutor } from "../../database.ts";
import { AutomationStudioProjectCommandLedgerStore as Store } from "../index.ts";
import { ledgerRows } from "./ledger-rows.ts";

const { claim, receipt } = ledgerRows;
const PROJECT = "project.1";
const MANY = 2_500;

type Read = { text: string; rows: number };
type Run = {
  store: Store;
  pool: AutomationStudioProjectDatabasePool;
  next(): Promise<ClientGatewayCommandClaim>;
  /** The claim that comes after every command so far. */
  claimNext(): Promise<unknown>;
  /** Takes back what was vouched for one command. */
  revoke(index: number): void;
  /** Statements run inside the store's transactions, and the rows each read. */
  reads: Read[];
  sent: ClientGatewayCommandClaim[];
};

/** A run that claims, settles and consumes one command after another; `standing`: its owner answers for every ticket at once. */
async function run(standing: boolean, operation: (held: Run) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "gateway-long-run-"));
  const pool = new AutomationStudioProjectDatabasePool({ rootDir: root });
  const store = await Store.open({ pool, projectId: PROJECT });
  const lease = await pool.acquire(PROJECT);
  try {
    // What is measured is the work, not how long the disk takes to say each write is safe.
    await lease.database.run("pragma synchronous=off");
    const reads: Read[] = [];
    const counted = (sql: AutomationStudioSqlExecutor): AutomationStudioSqlExecutor => ({
      ...sql,
      run: (text, params) => {
        reads.push({ text, rows: 0 });
        return sql.run(text, params);
      },
      get: async <T>(text: string, params?: readonly unknown[]) => {
        const row = await sql.get<T>(text, params);
        reads.push({ text, rows: row === undefined ? 0 : 1 });
        return row;
      },
      all: async <T>(text: string, params?: readonly unknown[]) => {
        const rows = await sql.all<T>(text, params);
        reads.push({ text, rows: rows.length });
        return rows;
      }
    });
    for (const kind of ["transaction", "readTransaction"] as const) {
      const original = lease.database[kind].bind(lease.database);
      vi.spyOn(lease.database, kind).mockImplementation((work) => original((sql) => work(counted(sql))));
    }
    const tickets = new Map<object, { claim: ClientGatewayCommandClaim; receipt: ClientGatewayCommandReceipt }>();
    const keys: object[] = [], sent: ClientGatewayCommandClaim[] = [];
    const admission = await store.openRunAdmission("run.1", { resolveConsumed: (ticket) => tickets.get(ticket) ?? null, ...(standing ? { allStand: () => tickets.size === keys.length } : {}) });
    await operation({
      store, pool, reads, sent,
      claimNext: () => store.claimForRun(claim(`invoke.${sent.length}`), admission),
      revoke: (index) => { tickets.delete(keys[index]!); },
      async next() {
        const input = claim(`invoke.${sent.length}`), ticket = {}, ack = receipt(input);
        if (!(await store.claimForRun(input, admission)).sendAllowed) throw new Error("not allowed to send");
        await store.commitReceipt(input, { ...ack, receivedAt: Date.now() });
        tickets.set(ticket, { claim: input, receipt: (await store.read(input))!.receipt! });
        keys.push(ticket);
        await store.consumeForRun(admission, ticket);
        sent.push(input);
        return input;
      }
    });
  } finally {
    vi.restoreAllMocks();
    await lease.release();
    await store.close();
    await pool.closeAll();
    if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error("Refusing nonowned fixture cleanup");
    await rm(root, { recursive: true, force: true });
  }
}

/** Statements as another process's connection writes them. */
async function elsewhere(pool: AutomationStudioProjectDatabasePool, ...statements: string[]): Promise<void> {
  const other = new AutomationStudioProjectDatabasePool({ rootDir: pool.rootDir });
  try {
    const lease = await other.acquire(PROJECT);
    try {
      await lease.database.run("pragma foreign_keys=off");
      for (const statement of statements) await lease.database.run(statement);
    } finally { await lease.release(); }
  } finally { await other.closeAll(); }
}

describe("a run of thousands of commands", () => {
  it("t1131 finding 10: the command after thousands reads what the second did, reads no table through, and takes no longer", async () => run(true, async (held) => {
    const cost = async (): Promise<{ reads: Read[]; ms: number }> => {
      const times: number[] = [];
      let reads: Read[] = [];
      for (let index = 0; index < 9; index += 1) {
        held.reads.length = 0;
        const started = performance.now();
        await held.next();
        times.push(performance.now() - started);
        reads = [...held.reads];
      }
      return { reads, ms: times.sort((a, b) => a - b)[4]! };
    };
    await held.next();
    const early = await cost();
    while (held.sent.length < MANY) await held.next();
    const late = await cost();
    expect(late.reads).toEqual(early.reads);
    expect(late.ms, `a command took ${early.ms.toFixed(1)} ms early and ${late.ms.toFixed(1)} ms after ${MANY}`).toBeLessThan(early.ms * 3 + 15);
    const lease = await held.pool.acquire(PROJECT);
    try {
      for (const text of new Set(late.reads.map((read) => read.text))) {
        if (!/^\s*(?:select|with)/iu.test(text)) continue;
        const plan = await lease.database.all<{ detail: string }>(`explain query plan ${text}`);
        expect(plan.map((step) => step.detail).filter((detail) => /^SCAN/u.test(detail) && !/INDEX (?:gateway_command_claims_misfiled_idx|mutation_records_ledger_unsound_idx)/u.test(detail)), text).toEqual([]);
      }
      expect(await lease.database.get("select count(*) as n from gateway_command_changes")).toEqual({ n: held.sent.length });
    } finally { await lease.release(); }
  }), 600_000);

  it.each<[string, (commandId: string) => string[], RegExp]>([
    ["lost its claim", (id) => [`delete from gateway_command_claims where command_id = '${id}'`], /missing_claim/u],
    ["is filed under another run in column and record", (id) => [`update gateway_command_claims set run_id = 'run.2', claim_json = replace(claim_json, '"run.1"', '"run.2"') where command_id = '${id}'`], /missing_claim|corrupt/u],
    ["lost its receipt", (id) => [`delete from gateway_command_receipts where command_id = '${id}'`], /missing_historical_join/u],
    ["has another receipt", (id) => [`update gateway_command_receipts set receipt_json = json_set(receipt_json, '$.status', 'failed') where command_id = '${id}'`], /corrupt_receipt/u],
    ["had its receipt written over", (id) => [`insert or replace into gateway_command_receipts select command_id, receipt_json, 'sha256:other', committed_at_ms from gateway_command_receipts where command_id = '${id}'`], /corrupt_receipt/u],
    ["was marked unknown", (id) => [`insert into gateway_command_unknowns values ('${id}', 'send_uncertain', 'sha256:other')`], /corrupt_unknown/u],
    ["was marked refused", (id) => [`insert into gateway_command_unsent_refusals values ('${id}', 'host_lease.stale', 1, 'sha256:other')`], /corrupt_unsent_refusal/u],
    ["lost the mutation that wrote it", (id) => [`delete from mutation_records where mutation_id = '${id}.claim'`], /corrupt_mutation_join/u],
    ["has that mutation under another id", (id) => [`update mutation_records set mutation_id = '${id}.unknown' where mutation_id = '${id}.receipt'`], /corrupt_mutation_join|missing_historical_join/u],
    ["has another response in it", (id) => [`update mutation_records set response_json = json_set(response_json, '$.proofDigest', 'sha256:other') where mutation_id = '${id}.receipt'`], /corrupt_mutation_join/u]
  ])("t1131 finding 10: the run's next claim is refused, each time it is asked, when a command consumed long before %s", async (_what, corrupt, refusal) => run(true, async (held) => {
    for (let index = 0; index < 60; index += 1) await held.next();
    await elsewhere(held.pool, ...corrupt(held.sent[3]!.binding.commandId));
    for (let again = 0; again < 2; again += 1) await expect(held.claimNext()).rejects.toThrow(refusal);
  }), 120_000);

  it("t1131 finding 10: a claim another process made in the run stands in front of the next, however many the run sent", async () => run(true, async (held) => {
    for (let index = 0; index < 60; index += 1) await held.next();
    const other = new AutomationStudioProjectDatabasePool({ rootDir: held.pool.rootDir });
    const competitor = await Store.open({ pool: other, projectId: PROJECT });
    try {
      await competitor.claim(claim("invoke.elsewhere"));
      await expect(held.claimNext()).rejects.toThrow("run_claim_conflict");
      const late = receipt(claim("invoke.elsewhere"));
      await competitor.commitReceipt(claim("invoke.elsewhere"), late);
      await expect(held.claimNext()).rejects.toThrow("run_claim_conflict");
    } finally {
      await competitor.close();
      await other.closeAll();
    }
  }), 120_000);

  it.each([["answers for every ticket at once", true], ["is asked for each", false]] as const)("t1131 finding 10: a ticket taken back long after it was consumed still stops the run, where its owner %s", async (_what, standing) => run(standing, async (held) => {
    for (let index = 0; index < 40; index += 1) await held.next();
    held.revoke(2);
    await expect(held.claimNext()).rejects.toThrow("run_claim_conflict");
  }), 120_000);
});
