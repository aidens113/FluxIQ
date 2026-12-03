// @fluxiq-test-group real-sql
// An adaptation's detail is read whole, however many artifacts and audit events it has.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationStudioProjectAdaptationStore } from "../adaptation-store.ts";
import { AutomationStudioProjectDatabasePool } from "../database.ts";
import { adaptationFixture, seedFlow } from "./seeded-flow.ts";

let rootDir = "";
let pools: AutomationStudioProjectDatabasePool[] = [];

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), "adaptation-whole-detail-"));
  pools = [];
});

afterEach(async () => {
  await Promise.all(pools.map((pool) => pool.closeAll()));
  await rm(rootDir, { recursive: true, force: true });
});

function createPool(): AutomationStudioProjectDatabasePool {
  const pool = new AutomationStudioProjectDatabasePool({ rootDir });
  pools.push(pool);
  return pool;
}

describe("an adaptation's whole detail", () => {
  it("reads every artifact into the detail and every audit event into its section, past the hundred of each it once read", async () => {
    const pool = createPool();
    await seedFlow(pool, "project.many-artifacts", "flow.main");
    const store = await AutomationStudioProjectAdaptationStore.open({ pool, projectId: "project.many-artifacts" });
    await store.putAdaptation({ adaptation: adaptationFixture({ adaptationId: "adaptation.many", status: "validated", updatedAt: 30 }), evidence: { observedState: { selector: "#old" } }, changedAt: 30 });
    const before = await store.mustGetAdaptation("adaptation.many");
    const lease = await pool.acquire("project.many-artifacts");
    for (let index = 0; index < 105; index += 1) {
      await lease.database.run("insert into adaptation_artifacts (artifact_id, adaptation_id, artifact_kind, object_id, sequence, summary, digest, created_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?)",
        [`adaptation.artifact.extra.${index}`, "adaptation.many", "evidence", before.artifacts[0]!.objectId, 1_000 + index, "extra", before.artifacts[0]!.digest, 31]);
    }
    await lease.release();
    for (let index = 0; index < 105; index += 1) await store.appendAuditEvent({ adaptationId: "adaptation.many", eventType: "created", reason: `extra ${index}`, createdAt: 40 + index });
    const detail = await store.mustGetAdaptation("adaptation.many");
    expect(detail.artifacts).toHaveLength(before.artifacts.length + 105);
    const audit = await store.getDetailSection({ adaptationId: "adaptation.many", section: "audit", limit: 5, offset: 100 });
    expect(audit.total).toBeGreaterThanOrEqual(106);
    expect(audit.items).toHaveLength(5);
    await store.close();
  });
});
