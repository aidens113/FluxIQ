// The fluxiq command's host loader threads a replacement instance and refuses an
// asynchronous registration, as the panel's loader does.

import { describe, expect, it, vi } from "vitest";
import type { FluxIQ } from "../../../framework/index.ts";
import { kioskEnvironment } from "../../../framework/environments/tests/made-up-environment.ts";
import * as environments from "../../../framework/environments/index.ts";
import { fluxIQHostModuleRegistration } from "../import-registration.ts";

describe("a module that default-exports an environment and has registerFluxIQHost", () => {
  it("registers the environment on the instance registerFluxIQHost returned, and returns that one", () => {
    const original = { name: "original" } as unknown as FluxIQ;
    const wrapped = { name: "wrapped" } as unknown as FluxIQ;
    const spy = vi.spyOn(environments, "registerEnvironment").mockImplementation(() => undefined);
    const register = fluxIQHostModuleRegistration({ registerFluxIQHost: () => wrapped, default: kioskEnvironment })!;
    expect(register(original)).toBe(wrapped);
    expect(spy).toHaveBeenCalledWith(wrapped, kioskEnvironment);
    spy.mockRestore();
  });

  it("refuses an asynchronous registerFluxIQHost", () => {
    const original = { name: "original" } as unknown as FluxIQ;
    const spy = vi.spyOn(environments, "registerEnvironment").mockImplementation(() => undefined);
    const register = fluxIQHostModuleRegistration({ registerFluxIQHost: async () => original, default: kioskEnvironment })!;
    expect(() => register(original)).toThrow("must be synchronous");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
