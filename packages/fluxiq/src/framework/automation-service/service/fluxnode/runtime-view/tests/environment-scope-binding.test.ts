// The host's scope port over registered environments, with t1113's real `environmentScopeAllows`: a FluxNode whose
// scope and start the environment allows starts; each refusal is refused with its cause.
import { describe, expect, it } from "vitest";
import { defineEnvironment, type Environment } from "@fluxiq/contracts/environment-nodes";
import { environmentScopeAllows } from "../../../../../environments/scope/index.ts";
import { kioskEnvironment } from "../../../../../environments/tests/made-up-environment.ts";
import { AutomationStudioRuntimeBundles } from "../../../../../../runtime/automation-runtimes/index.ts";
import { fluxNodeEnvironmentScopeOf, fluxNodeEnvironmentScopeProblem } from "../index.ts";

const registry = new AutomationStudioRuntimeBundles();
registry.register({ runtime: kioskEnvironment.runtime, domainId: "kiosk" });
const view = registry.forRuntime(kioskEnvironment.runtime)!;
const restricted: Parameters<typeof fluxNodeEnvironmentScopeProblem>[2] = { runtime: kioskEnvironment.runtime, start: "ticketing", scope: { acts: [], apps: ["ticketing"] } };
const grantsOnly: Parameters<typeof fluxNodeEnvironmentScopeProblem>[2] = { runtime: kioskEnvironment.runtime, start: "ticketing", scope: { acts: ["money"] } };

function portFor(environment: Environment | undefined) {
  return fluxNodeEnvironmentScopeOf<Environment>({ environmentOf: () => environment }, environmentScopeAllows);
}
function withScope(scope: NonNullable<Environment["scope"]>): Environment {
  return defineEnvironment({ ...kioskEnvironment, scope });
}

describe("the scope port over registered environments", () => {
  it("starts a FluxNode whose scope and start the environment allows", () => {
    expect(fluxNodeEnvironmentScopeProblem(portFor(withScope({ start: () => true, allows: () => true })), view, restricted)).toBeUndefined();
    expect(fluxNodeEnvironmentScopeProblem(portFor(kioskEnvironment), view, grantsOnly)).toBeUndefined();
  });

  it("refuses an environment that is not registered", () => {
    expect(fluxNodeEnvironmentScopeProblem(portFor(undefined), view, grantsOnly)).toMatch(/No environment here is known/u);
  });

  it("refuses a start the environment refuses, and one it cannot check", () => {
    expect(fluxNodeEnvironmentScopeProblem(portFor(withScope({ start: () => "Start from the ticket screen." })), view, grantsOnly)).toBe("Start from the ticket screen.");
    expect(fluxNodeEnvironmentScopeProblem(portFor(withScope({ start: () => { throw new Error("broken"); } })), view, grantsOnly)).toMatch(/could not check this FluxNode's start/u);
  });

  it("refuses a restricted scope the environment cannot judge, refuses, or fails to judge", () => {
    expect(fluxNodeEnvironmentScopeProblem(portFor(kioskEnvironment), view, restricted)).toMatch(/does not let this FluxNode's scope run there/u);
    expect(fluxNodeEnvironmentScopeProblem(portFor(withScope({ allows: () => false })), view, restricted)).toMatch(/does not let this FluxNode's scope run there/u);
    expect(fluxNodeEnvironmentScopeProblem(portFor(withScope({ allows: () => { throw new Error("broken"); } })), view, restricted)).toMatch(/does not let this FluxNode's scope run there/u);
  });

  it("refuses when the registry lookup itself throws", () => {
    const port = fluxNodeEnvironmentScopeOf<Environment>({ environmentOf: () => { throw new Error("gone"); } }, environmentScopeAllows);
    expect(fluxNodeEnvironmentScopeProblem(port, view, grantsOnly)).toMatch(/could not tell which environment/u);
  });

  it("judges on the environment's held view when there is one", () => {
    const seen: number[] = [];
    const env = withScope({
      allows: (held) => {
        seen.push(held.nodes.length);
        return true;
      }
    });
    const held = { nodes: [{ ref: "a", attributes: { text: "x" } }], settled: true };
    const port = fluxNodeEnvironmentScopeOf<Environment>({ environmentOf: () => env, viewOf: () => held }, environmentScopeAllows);
    expect(fluxNodeEnvironmentScopeProblem(port, view, restricted)).toBeUndefined();
    expect(fluxNodeEnvironmentScopeProblem(portFor(env), view, restricted)).toBeUndefined();
    expect(seen).toEqual([1, 0]);
  });
});
