import { expect, it } from "vitest";
import type { EnvironmentRecord } from "fluxiq/platform";
import { createStoreRunningTransitions } from "../store-running-transitions";

function record(observed: EnvironmentRecord["observed"], operationId = "op-1", environmentId = "env-a"): EnvironmentRecord {
  return { environmentId, accountId: "account-a", workspaceId: "workspace-a", driver: "fake", desired: "running", observed, operationId };
}

function world(initial: EnvironmentRecord[]) {
  let records = initial;
  let nowMs = 100;
  const source = createStoreRunningTransitions({ store: { listAll: async () => records }, now: () => nowMs });
  const set = (next: EnvironmentRecord[], at: number) => {
    records = next;
    nowMs = at;
  };
  return { source, set };
}

it("reports each observed change once, with ids that depend only on the environment, the operation and the state", async () => {
  const w = world([record("running")]);
  const first = await w.source.list({ afterCursor: null });
  expect(first.transitions).toEqual([{ transitionId: "env-a:op-1:running", environmentId: "env-a", accountId: "account-a", workspaceId: "workspace-a", state: "running", atMs: 100 }]);
  w.set([record("running")], 200);
  expect((await w.source.list({ afterCursor: first.cursor })).transitions).toEqual([]);
  w.set([record("stopped", "op-2")], 300);
  const stopped = await w.source.list({ afterCursor: first.cursor });
  expect(stopped.transitions).toEqual([expect.objectContaining({ transitionId: "env-a:op-2:stopped", state: "stopped", atMs: 300 })]);
});

it("counts a second run of one operation after a crash as its own change, and a purged running record as stopped", async () => {
  const w = world([record("running")]);
  await w.source.list({ afterCursor: null });
  w.set([record("crashed")], 200);
  await w.source.list({ afterCursor: null });
  w.set([record("running")], 300);
  const again = await w.source.list({ afterCursor: null });
  expect(again.transitions.map((change) => change.transitionId)).toEqual(["env-a:op-1:running", "env-a:op-1:running:2"]);
  w.set([], 400);
  expect((await w.source.list({ afterCursor: again.cursor })).transitions).toEqual([expect.objectContaining({ transitionId: "env-a:op-1:stopped", state: "stopped", atMs: 400 })]);
});

it("answers everything to a cursor from another start, so a restarted source skips nothing", async () => {
  const w = world([record("running")]);
  expect((await w.source.list({ afterCursor: "999.50" })).transitions).toHaveLength(1);
});
