// The recordings and offline-engine options: optional, default on, and never part of the spec hash.
import { describe, expect, it } from "vitest";
import { fluxNodeOptionsSchema, fluxNodeSpecIdentity, resolveFluxNodeOptions, type FluxNodeSpec } from "../index.ts";

const SPEC = { name: "a.b", runtime: "web", goal: "Find it", start: { kind: "none" }, scope: { acts: ["read"] }, hasCheck: false } as unknown as FluxNodeSpec;

describe("recordings and offlineEngine options", () => {
  it("are optional booleans on input and refuse anything else", () => {
    expect(fluxNodeOptionsSchema.safeParse({}).success).toBe(true);
    expect(fluxNodeOptionsSchema.safeParse({ recordings: false, offlineEngine: false }).success).toBe(true);
    expect(fluxNodeOptionsSchema.safeParse({ recordings: "no" }).success).toBe(false);
    expect(fluxNodeOptionsSchema.safeParse({ offlineEngine: 0 }).success).toBe(false);
  });

  it("default to true, and an override wins over the declaration", () => {
    expect(resolveFluxNodeOptions(undefined, undefined)).toMatchObject({ recordings: true, offlineEngine: true });
    expect(resolveFluxNodeOptions({ recordings: false }, undefined)).toMatchObject({ recordings: false, offlineEngine: true });
    expect(resolveFluxNodeOptions({ offlineEngine: false }, { offlineEngine: true })).toMatchObject({ offlineEngine: true });
  });

  it("stay out of the spec identity that the hash is made from", () => {
    const withOptions = { ...SPEC, options: { recordings: false, offlineEngine: false } } as FluxNodeSpec;
    expect(fluxNodeSpecIdentity(withOptions)).toEqual(fluxNodeSpecIdentity(SPEC));
  });
});
