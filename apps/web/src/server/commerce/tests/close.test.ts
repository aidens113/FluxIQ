// @fluxiq-test-group real-sql
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Shutdown closes the composed commerce ledger, whose connection is kept between operations (t1121),
// so the server's exit never waits on the idle timer and the files can be removed at once. The
// composition is the real one over a real ledger with the fake provider; only the FluxIQ instance is
// a stand-in.

const runtime = vi.hoisted(() => ({ fluxiq: { paths: { fluxiq: "" } } }));
vi.mock("../../../lib/fluxiq", () => ({ getFluxIQAfterReload: async () => runtime.fluxiq }));

import { closeCommerceServices } from "../close";
import { composedCommerce } from "../compose-commerce";
import { commerceCompositions, type CommerceComposition } from "../compositions";

/** A composition whose close fails with `message`; only `close` is used by what is under test. */
function stub(message: string): CommerceComposition {
  const unused = (name: string) => () => { throw new Error(`${name} is not under test`); };
  return {
    service: new Proxy({}, { get: (_target, name) => unused(String(name)) }) as CommerceComposition["service"],
    admission: new Proxy({}, { get: (_target, name) => unused(String(name)) }) as CommerceComposition["admission"],
    stop: () => undefined,
    close: async () => { throw new Error(message); }
  };
}

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-commerce-close-"));
  runtime.fluxiq = { paths: { fluxiq: root } };
  const secret = path.join(root, "webhook-secret");
  await writeFile(secret, "whsec_commerce_close_test_secret");
  const config = path.join(root, "commerce.json");
  await writeFile(config, JSON.stringify({
    provider: "fake", allowTrial: false, graceMs: 0, retentionMs: 0, refreshAfterMs: 3_600_000, webhookSecretFile: secret,
    plans: { shared: { priceId: "price_shared", grants: [{ key: "cloud.shared", allocation: "shared", capabilities: ["execute"], regions: ["region-a"] }] } }
  }));
  vi.stubEnv("FLUXIQ_COMMERCE_CONFIG_FILE", config);
  vi.stubEnv("FLUXIQ_PUBLIC_ORIGIN", "http://localhost:3000");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeCommerceServices(root);
  await rm(root, { recursive: true, force: true });
});

describe("closing the commerce services", () => {
  it("closes the composed ledger's kept connection and forgets the composition", async () => {
    const composition = await composedCommerce();
    expect(composition).not.toBeNull();
    // A ledger read: the reconciliation pass lists the provider's subscriptions.
    await composition!.service.reconcileDue();
    await closeCommerceServices(root);
    expect([...commerceCompositions.keys()].filter((key) => JSON.parse(key)[0] === path.resolve(root))).toEqual([]);
    // No retries: the ledger's kept connection, left open, would make this fail on Windows.
    await rm(path.join(root, "platform", "commerce", "global.sqlite"));
  });

  it("leaves another root's composition alone and reports a ledger that cannot close", async () => {
    const other = JSON.stringify([path.resolve(root, "other"), "config"]);
    const failing = JSON.stringify([path.resolve(root), "failing"]);
    commerceCompositions.set(other, Promise.resolve(stub("must not close")));
    commerceCompositions.set(failing, Promise.resolve(stub("ledger close failed")));
    try {
      await expect(closeCommerceServices(root)).rejects.toThrow("Commerce ledgers could not all close cleanly.");
      expect(commerceCompositions.has(failing)).toBe(false);
      expect(commerceCompositions.has(other)).toBe(true);
    } finally {
      commerceCompositions.delete(other);
    }
  });
});
