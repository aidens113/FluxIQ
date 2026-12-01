// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeEnvironmentStore } from "../close-environment-store";
import { getEnvironmentStore } from "../environment-store";
import { getEnvironmentHoldings } from "../holdings";

// Shutdown closes a root's environment store, whose connection is kept between operations (t1121),
// and forgets it with its holdings, so a runtime started on the root again gets one new store.

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-environment-close-"));
});
afterEach(async () => {
  await closeEnvironmentStore(root);
  await rm(root, { recursive: true, force: true });
});

describe("closing the environment store", () => {
  it("closes the root's kept connection and forgets the store and its holdings", async () => {
    const store = getEnvironmentStore(root);
    const holdings = getEnvironmentHoldings(root);
    await store.listAll();
    await closeEnvironmentStore(root);
    // No retries: the store's kept connection, left open, would make this fail on Windows.
    await rm(path.join(root, "platform", "environments", "global.sqlite"));
    expect(getEnvironmentStore(root)).not.toBe(store);
    expect(getEnvironmentHoldings(root)).not.toBe(holdings);
  });

  it("opens nothing for a root that never had a store", async () => {
    await expect(closeEnvironmentStore(path.join(root, "unused"))).resolves.toBeUndefined();
  });
});
