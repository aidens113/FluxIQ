import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT, automationStudioStateRouteGuard } from "../index.ts";

/** A guard over a progress whose mark the test moves, and how often it was told of a route. */
function guarded() {
  const progress = { at: 0, routes: 0 };
  const guard = automationStudioStateRouteGuard({ mark: () => progress.at, routed: () => { progress.routes += 1; } });
  return { progress, guard };
}

describe("the state-route guard", () => {
  it("allows three returns to one node without progress and stops the fourth", () => {
    const { guard } = guarded();
    expect(guard.admit("x")).toEqual({ admitted: true });
    for (let index = 0; index < AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT; index += 1) expect(guard.admit("x")).toEqual({ admitted: true });
    expect(guard.admit("x")).toEqual({ admitted: false, returns: 4 });
  });

  it("resets the count when the run made progress between two routes", () => {
    const { guard, progress } = guarded();
    for (let index = 0; index <= AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT; index += 1) expect(guard.admit("x").admitted).toBe(true);
    progress.at = 1;
    expect(guard.admit("x")).toEqual({ admitted: true });
    for (let index = 0; index < AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT; index += 1) expect(guard.admit("x").admitted).toBe(true);
    expect(guard.admit("x").admitted).toBe(false);
  });

  it("admits a return after every bit of progress, however many times: no count of routes that get somewhere refuses one (t1131)", () => {
    const { guard, progress } = guarded();
    for (progress.at = 0; progress.at < 100; progress.at += 1) expect(guard.admit("x")).toEqual({ admitted: true });
  });

  it("counts routes into different nodes separately, and tells the progress of each it admits", () => {
    const { guard, progress } = guarded();
    for (let index = 0; index <= AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT; index += 1) guard.admit("x");
    expect(guard.admit("y")).toEqual({ admitted: true });
    expect(guard.admit("x").admitted).toBe(false);
    expect(progress.routes).toBe(AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT + 2);
  });
});
