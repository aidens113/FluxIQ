import { describe, expect, it } from "vitest";
import { createModelPresentationLedger } from "../index.ts";

describe("model presentation ledger", () => {
  it("resolves an id only for its owner under the latest generation", () => {
    const ledger = createModelPresentationLedger<string>("c");
    const owner = {};
    const first = { owner, generation: {} };
    const id = ledger.issue(first, "record");
    expect(id).toHaveLength(ledger.idLength);
    expect(ledger.resolve(first, id)).toEqual({ ok: true, record: "record" });
    expect(ledger.resolve(first, id)).toEqual({ ok: true, record: "record" });
    expect(ledger.resolve({ owner: {}, generation: first.generation }, id)).toEqual({ ok: false, reason: "foreign_owner" });
    const second = { owner, generation: {} };
    expect(ledger.resolve(second, id)).toEqual({ ok: false, reason: "stale_generation" });
    expect(ledger.resolve(first, id)).toEqual({ ok: false, reason: "stale_generation" });
    expect(() => ledger.issue(first, "revived")).toThrow("model_presentation.stale_authority");
    expect(ledger.resolve({ owner: {}, generation: {} }, id)).toEqual({ ok: false, reason: "foreign_owner" });
  });

  it("refuses forged, altered and other-instance ids, and forgets released owners", () => {
    const ledger = createModelPresentationLedger<number>("h");
    const other = createModelPresentationLedger<number>("h");
    const authority = { owner: {}, generation: {} };
    const id = ledger.issue(authority, 1);
    const foreign = other.issue(authority, 2);
    expect(ledger.resolve(authority, foreign)).toEqual({ ok: false, reason: "restarted" });
    const altered = id.slice(0, -1) + (id.endsWith("A") ? "B" : "A");
    for (const forged of [altered, "h", "", `${id}x`, `c${id.slice(1)}`, 7, null]) expect(ledger.resolve(authority, forged)).toEqual({ ok: false, reason: "unknown" });
    ledger.release(authority.owner);
    expect(ledger.resolve(authority, id)).toEqual({ ok: false, reason: "unknown" });
  });
});
