import { expect, expectTypeOf, it } from "vitest";
import { AutomationStudioService } from "../index.ts";

it("the public service type has no callable build entry: a build runs as a FluxNode (t1114 B2)", () => {
  expectTypeOf<AutomationStudioService["generateFlowBootstrapAdaptation"]>().toBeNever();
  expectTypeOf<ReturnType<AutomationStudioService["bindRuntimeService"]>["generateFlowBootstrapAdaptation"]>().toBeNever();
});

it("a host can still construct the service", () => {
  expect(typeof AutomationStudioService).toBe("function");
});
