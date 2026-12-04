// @fluxiq-test-group real-sql
// t1131 finding 10: a project's whole command history is read once by a store, a claim after that costs the same however
// long it is, and a process of an earlier build writing into an upgraded project stops no run but its own.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AutomationStudioSchemaMigrationRunner } from "../../../schema-migrations.ts";
import { automationStudioSchemaMigrationOrder } from "../../../migration-order/index.ts";
import { AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS } from "../../administration.ts";
import { AutomationStudioProjectDatabasePool } from "../../database.ts";
import { ClientGatewayCommandLedgerController as Rules, type ClientGatewayCommandClaim, type ClientGatewayCommandReceipt } from "../../../../../../client-gateway/service/command-ledger/index.ts";
import { AUTOMATION_STUDIO_COMMAND_LEDGER_MIGRATION, AUTOMATION_STUDIO_COMMAND_UNSENT_MIGRATION, AutomationStudioProjectCommandLedgerStore as Store, type AutomationStudioCommandRunAdmission } from "../index.ts";
import { ledgerRows } from "./ledger-rows.ts";

const { claim, receipt, history } = ledgerRows;
const PROJECT = "project.1";

async function fixture(operation: (pool: AutomationStudioProjectDatabasePool, other: AutomationStudioProjectDatabasePool) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "gateway-history-"));
  const pool = new AutomationStudioProjectDatabasePool({ rootDir: root }), other = new AutomationStudioProjectDatabasePool({ rootDir: root });
  try { await operation(pool, other); } finally {
    vi.restoreAllMocks();
    await pool.closeAll();
    await other.closeAll();
    if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error("Refusing nonowned fixture cleanup");
    await rm(root, { recursive: true, force: true });
  }
}

async function withStore<T>(pool: AutomationStudioProjectDatabasePool, operation: (store: Store) => Promise<T>): Promise<T> {
  const store = await Store.open({ pool, projectId: PROJECT });
  try { return await operation(store); } finally { await store.close(); }
}

/** Runs statements on the project's file, as another process's connection does. */
async function written(pool: AutomationStudioProjectDatabasePool, ...statements: Array<string | [string, unknown[]]>): Promise<void> {
  const lease = await pool.acquire(PROJECT);
  try {
    await lease.database.run("pragma foreign_keys=off");
    for (const statement of statements) await (typeof statement === "string" ? lease.database.run(statement) : lease.database.run(...statement));
  } finally { await lease.release(); }
}

/** A run that claims, settles and consumes commands one after another. */
async function aRun(store: Store, runId: string) {
  const tickets = new WeakMap<object, { claim: ClientGatewayCommandClaim; receipt: ClientGatewayCommandReceipt }>();
  const admission: AutomationStudioCommandRunAdmission = await store.openRunAdmission(runId, { resolveConsumed: (ticket) => tickets.get(ticket) ?? null });
  return {
    admission,
    async command(invocationId: string): Promise<ClientGatewayCommandClaim> {
      const input = claim(invocationId, runId), ticket = {};
      expect((await store.claimForRun(input, admission)).sendAllowed).toBe(true);
      const ack = receipt(input);
      await store.commitReceipt(input, ack);
      tickets.set(ticket, { claim: input, receipt: ack });
      await store.consumeForRun(admission, ticket);
      return input;
    }
  };
}

/** The claim rows and mutation a process of the build before the run column writes, by its own statements. */
function previousBuildClaim(input: ClientGatewayCommandClaim): Array<[string, unknown[]]> {
  const commandId = input.binding.commandId, proofDigest = Rules.digest({ claim: input, claimedAt: 1 });
  return [
    ["insert into gateway_command_claims(command_id,claim_json,proof_digest,claimed_at_ms) values(?,?,?,?)", [commandId, JSON.stringify(input), proofDigest, 1]],
    ["insert into mutation_records(mutation_id,operation_kind,owner_kind,owner_id,request_digest,status,response_json,created_at_ms,updated_at_ms) values(?,'gateway_command.claim','gateway_command',?,?,'committed',?,1,1)", [`${commandId}.claim`, commandId, Rules.digest(input), JSON.stringify({ commandId, operation: "claim", proofDigest })]]
  ];
}

describe("the whole command history", () => {
  it("t1131 finding 10: a claim does not slow with other runs' history", async () => {
    const commandMs = async (others: number): Promise<number> => {
      let median = 0;
      await fixture(async (pool) => {
        await withStore(pool, async (store) => {
          if (others > 0) await history(pool, others);
          const run = await aRun(store, "run.1");
          const times: number[] = [];
          for (let index = 0; index < 15; index += 1) {
            const started = performance.now();
            await run.command(`invoke.${index}`);
            times.push(performance.now() - started);
          }
          median = times.sort((a, b) => a - b)[7]!;
        });
      });
      return median;
    };
    const few = await commandMs(100), many = await commandMs(30_000);
    expect(many, `a command took ${few.toFixed(1)} ms beside 100 others and ${many.toFixed(1)} ms beside 30,000`).toBeLessThan(few * 4 + 25);
  }, 240_000);

  it("t1131 finding 10: the whole history is read once by a store, and no statement a claim runs reads a table through", async () => fixture(async (pool) => {
    await withStore(pool, async (store) => {
      await history(pool, 300);
      const lease = await pool.acquire(PROJECT);
      try {
        const asked: string[] = [];
        for (const kind of ["transaction", "readTransaction"] as const) {
          const original = lease.database[kind].bind(lease.database);
          vi.spyOn(lease.database, kind).mockImplementation((operation) => original((sql) => operation({
            ...sql,
            get: (text, params) => {
              asked.push(text);
              return sql.get(text, params);
            },
            all: (text, params) => {
              asked.push(text);
              return sql.all(text, params);
            }
          })));
        }
        const run = await aRun(store, "run.1");
        expect(asked.filter((text) => text.includes("not exists"))).toHaveLength(4);
        asked.length = 0;
        await run.command("invoke.1");
        await store.openRunAdmission("run.2");
        expect(asked.filter((text) => text.includes("not exists"))).toEqual([]);
        const plans = await Promise.all([...new Set(asked)].map(async (text) => ({ text, plan: (await lease.database.all<{ detail: string }>(`explain query plan ${text}`)).map((step) => step.detail) })));
        expect(plans.length).toBeGreaterThan(5);
        // A scan of an index that holds only unsound rows is a read of nothing in a sound ledger.
        const through = plans.flatMap(({ plan }) => plan).filter((detail) => /^SCAN/u.test(detail) && !/INDEX (?:gateway_command_claims_misfiled_idx|mutation_records_ledger_unsound_idx)/u.test(detail));
        expect(through).toEqual([]);
      } finally { await lease.release(); }
    });
  }), 120_000);

  it.each<[string, (held: ClientGatewayCommandClaim) => string, RegExp]>([
    ["another run's claim is filed under a run its record does not name", () => "update gateway_command_claims set run_id = 'run.7' where run_id = 'run.9'", /corrupt_claim_key/u],
    ["another run's claim names another project", () => "update gateway_command_claims set claim_json = json_set(claim_json, '$.binding.projectId', 'project.2') where run_id = 'run.9'", /project_conflict/u],
    ["another run's mutation has an outcome Core never gives", () => "update mutation_records set status = 'started' where owner_id in (select command_id from gateway_command_claims where run_id = 'run.9')", /invalid_mutation_status/u],
    ["another run's mutation has another owner", () => "update mutation_records set owner_id = 'someone' where owner_id in (select command_id from gateway_command_claims where run_id = 'run.9')", /invalid_mutation_inventory/u],
    ["a command this run consumed lost its claim", (held) => `delete from gateway_command_claims where command_id = '${held.binding.commandId}'`, /missing_claim/u],
    ["a command this run consumed has another receipt", (held) => `update gateway_command_receipts set receipt_json = json_set(receipt_json, '$.status', 'failed') where command_id = '${held.binding.commandId}'`, /corrupt_receipt/u],
    ["a command this run consumed has another claim time", (held) => `update gateway_command_claims set claimed_at_ms = claimed_at_ms + 1 where command_id = '${held.binding.commandId}'`, /corrupt_claim/u]
  ])("t1131 finding 10: a store open for long still refuses its run's next claim when %s, written by another process", async (_what, corrupt, refusal) => fixture(async (pool, other) => {
    await withStore(pool, async (store) => {
      await store.claim(claim("invoke.1", "run.9"));
      const run = await aRun(store, "run.1");
      const held = await run.command("invoke.1");
      await written(other, corrupt(held));
      await expect(store.claimForRun(claim("invoke.2"), run.admission)).rejects.toThrow(refusal);
    });
  }), 120_000);

  it("t1131 finding 10: migrates a project the previous build wrote, and every claim in it still holds its run", async () => fixture(async (pool) => {
    const lease = await pool.acquire(PROJECT);
    try {
      await new AutomationStudioSchemaMigrationRunner({ database: lease.database, migrations: automationStudioSchemaMigrationOrder(AUTOMATION_STUDIO_PROJECT_ADMINISTRATION_MIGRATIONS, [AUTOMATION_STUDIO_COMMAND_LEDGER_MIGRATION, AUTOMATION_STUDIO_COMMAND_UNSENT_MIGRATION]) }).migrate();
      for (let index = 0; index < 250; index += 1) for (const [sql, params] of previousBuildClaim(claim(`invoke.${index}`, `run.${index % 5}`))) await lease.database.run(sql, params);
    } finally { await lease.release(); }
    await withStore(pool, async (store) => {
      expect((await store.readRun("run.3")).records).toHaveLength(50);
      for (const runId of ["run.0", "run.4"]) await expect(store.openRunAdmission(runId)).rejects.toThrow("prior_run_claim");
      const run = await aRun(store, "run.new");
      await run.command("invoke.1");
      await run.command("invoke.2");
    });
  }), 120_000);

  it("t1131 finding 10: a claim the previous build writes into an upgraded project holds its own run and stops no other", async () => fixture(async (pool, other) => {
    await withStore(pool, async (store) => {
      const open = await aRun(store, "run.open");
      await written(other, ...previousBuildClaim(claim("invoke.1", "run.old")));
      await open.command("invoke.1");
      const fresh = await aRun(store, "run.fresh");
      await fresh.command("invoke.1");
      await expect(store.openRunAdmission("run.old")).rejects.toThrow("prior_run_claim");
      expect((await store.readRun("run.old")).records.map((record) => record.state)).toEqual(["pending"]);
      // In a run this build is working too: the other process's command stands in front of the next one.
      await written(other, ...previousBuildClaim(claim("invoke.9", "run.open")));
      await expect(store.claimForRun(claim("invoke.2", "run.open"), open.admission)).rejects.toThrow("run_claim_conflict");
    });
    await withStore(pool, async (store) => { await store.openRunAdmission("run.later"); });
  }), 120_000);
});
