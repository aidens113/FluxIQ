import { describe, expect, it } from "vitest";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentScopeAllows } from "../index.ts";

describe("a FluxNode's scope on an environment", () => {
  it("allows a scope that only grants acts anywhere", () => {
    expect(environmentScopeAllows(kioskEnvironment, paymentScreen(), { acts: ["money"] })).toBe(true);
  });

  it("fails closed when the scope restricts where it runs and the environment cannot judge it", () => {
    expect(environmentScopeAllows(kioskEnvironment, paymentScreen(), { acts: [], apps: ["ticketing"] })).toBe(false);
  });

  it("asks the environment's own judgement, and fails closed when it throws", () => {
    const judged = (allows: NonNullable<NonNullable<Parameters<typeof defineEnvironment>[0]["scope"]>["allows"]>) => defineEnvironment({ ...kioskEnvironment, scope: { allows } });
    expect(environmentScopeAllows(judged((_view, scope) => scope.apps?.includes("ticketing") === true), paymentScreen(), { acts: [], apps: ["ticketing"] })).toBe(true);
    expect(environmentScopeAllows(judged(() => false), paymentScreen(), { acts: [], apps: ["ticketing"] })).toBe(false);
    expect(environmentScopeAllows(judged(() => { throw new Error("unreadable"); }), paymentScreen(), { acts: [], apps: ["ticketing"] })).toBe(false);
  });
});
