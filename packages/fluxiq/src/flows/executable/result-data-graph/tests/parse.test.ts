import { expect, it } from "vitest";
import { parseResultDataGraphV1 } from "../index.ts";

const value = { version: 1, graph: { flowId: "result", nodes: [], edges: [] }, sources: {}, output: { nodeId: "output", portId: "records" } };
it("clones only the closed reusable declaration without carrying host authority", () => {
  const parsed = parseResultDataGraphV1(value);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  expect(parsed.value).not.toBe(value);
  expect(parsed.value.graph.nodes).not.toBe(value.graph.nodes);
  expect(parseResultDataGraphV1({ ...value, graph: { ...value.graph, projectId: "foreign" } }).ok).toBe(false);
  expect(parseResultDataGraphV1({ ...value, sources: { read: { stepKey: "s1", outputId: "records", captureId: "forged" } } }).ok).toBe(false);
});
it("never invokes an accessor and rejects cycles/nonfinite authored values", () => {
  let invoked = false;
  const accessor = Object.defineProperty({}, "version", { enumerable: true, get() {
    invoked = true;
    return 1;
  } });
  expect(parseResultDataGraphV1(accessor).ok).toBe(false);
  expect(invoked).toBe(false);
  const cycle: Record<string, unknown> = { ...value };
  cycle.cycle = cycle;
  expect(parseResultDataGraphV1(cycle).ok).toBe(false);
  expect(parseResultDataGraphV1({ ...value, bad: Number.POSITIVE_INFINITY }).ok).toBe(false);
});
