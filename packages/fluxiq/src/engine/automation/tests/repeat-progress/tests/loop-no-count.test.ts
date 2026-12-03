// The Loop node's old default of 25 repeats was read by no executor: it ran while its condition held, and the
// number only appeared among its outputs (t1131 finding 16). It now declares no count, and a Loop routes by its
// condition alone; nothing here ends a Loop by a count.
import { describe, expect, it } from "vitest";
import { controlFlowNodes } from "../../../../../components/automation/control-flow/index.ts";
import type { AutomationNodeExecutionContext } from "../../../../../components/automation/index.ts";

const loop = controlFlowNodes.find((node) => node.id === "builtin.control.loop")!;
const run = (condition: boolean, parameters: AutomationNodeExecutionContext["parameters"] = {}) =>
  loop.execute!({ inputs: { condition }, parameters } as unknown as AutomationNodeExecutionContext);

describe("t1131 finding 16: a Loop with no count written", () => {
  it("t1131 finding 16: declares no maximum of repeats", () => {
    expect(loop.parameters.map((parameter) => parameter.id)).toEqual(["startIndex", "increment"]);
  });

  it("t1131 finding 16: repeats while its condition holds, however many times it is reached, and reports no count", async () => {
    for (let pass = 0; pass < 200; pass += 1) expect(await run(true)).toMatchObject({ status: "success", route: "body" });
    const done = await run(false);
    expect(done).toMatchObject({ status: "success", route: "done" });
    expect(done.outputs).not.toHaveProperty("maxIterations");
  });
});
