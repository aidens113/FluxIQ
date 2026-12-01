// The environment a FluxNode runs in (t1114 I-2): the bound one with no registry or nothing registered for
// its runtime, the registered view, or a refusal for a runtime nothing serves.
import { describe, expect, it } from "vitest";
import type { AutomationStudioRuntimeView } from "../../../../../../runtime/automation-runtimes/index.ts";
import { AutomationStudioRuntimeBundles } from "../../../../../../runtime/automation-runtimes/index.ts";
import { fluxNodeEnvironmentScopeProblem, fluxNodeRuntimeView, type FluxNodeEnvironment, type FluxNodeEnvironmentScope } from "../index.ts";

describe("fluxNodeRuntimeView", () => {
  it("with no registry, every runtime is the bound environment", () => {
    expect(fluxNodeRuntimeView(undefined, "web")).toEqual({});
  });

  it("a registry with nothing registered for the runtime answers its fallback, which is the bound environment", () => {
    const bound = fluxNodeRuntimeView(new AutomationStudioRuntimeBundles(), "web");
    expect("view" in bound && bound.view).toBeFalsy();
    expect("selected" in bound && bound.selected).toBeTruthy();
  });

  it("a registered runtime is its view, passed on", () => {
    const bundles = new AutomationStudioRuntimeBundles();
    bundles.register({ runtime: "library", domainId: "library" });
    const chosen = fluxNodeRuntimeView(bundles, "library");
    expect("view" in chosen && chosen.view?.domainId).toBe("library");
  });

  it("a runtime nothing serves is refused in words", () => {
    const none = { forRuntime: (): AutomationStudioRuntimeView | undefined => undefined };
    expect(fluxNodeRuntimeView(none, "android")).toEqual({ unserved: "No environment here serves the runtime \"android\"." });
  });
});

describe("fluxNodeEnvironmentScopeProblem", () => {
  const view = { runtime: "library", domainId: "library" } as AutomationStudioRuntimeView;
  const spec = { runtime: "library", start: "library://account", scope: { sites: ["library.example"], acts: [] } };
  const port = (environment: FluxNodeEnvironment | undefined, allows: boolean | (() => boolean)): FluxNodeEnvironmentScope => ({
    environmentOf: () => environment,
    allows: () => (typeof allows === "function" ? allows() : allows)
  });

  it("checks nothing with no port bound, or no view selected", () => {
    expect(fluxNodeEnvironmentScopeProblem(undefined, view, spec)).toBeUndefined();
    expect(fluxNodeEnvironmentScopeProblem(port(undefined, false), undefined, spec)).toBeUndefined();
  });

  it("lets a FluxNode run where its environment accepts its start and allows its scope", () => {
    expect(fluxNodeEnvironmentScopeProblem(port({ scope: { start: () => true } }, true), view, spec)).toBeUndefined();
  });

  it("fails closed: an unknown environment, a start it refuses or cannot check, and a scope it refuses or cannot judge", () => {
    expect(fluxNodeEnvironmentScopeProblem(port(undefined, true), view, spec)).toMatch(/No environment here is known/u);
    expect(fluxNodeEnvironmentScopeProblem(port({ scope: { start: () => "Start on the account page." } }, true), view, spec)).toBe("Start on the account page.");
    expect(fluxNodeEnvironmentScopeProblem(port({ scope: { start: () => { throw new Error("broken"); } } }, true), view, spec)).toMatch(/could not check this FluxNode's start/u);
    expect(fluxNodeEnvironmentScopeProblem(port({}, false), view, spec)).toMatch(/does not let this FluxNode's scope run there/u);
    expect(fluxNodeEnvironmentScopeProblem(port({}, () => { throw new Error("broken"); }), view, spec)).toMatch(/does not let this FluxNode's scope run there/u);
  });
});
