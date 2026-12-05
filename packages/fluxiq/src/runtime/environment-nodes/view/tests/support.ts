import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";

/** An attributes table for tests: kind and label are shown in their own formats, value is named, the rest are never shown. */
export const TEST_ATTRIBUTES: EnvironmentNodeAttributes = {
  kind: { showToModel: true, modelFormat: "value" },
  label: { showToModel: true, modelFormat: "quoted" },
  value: { showToModel: true },
  key: { weight: 1, showToModel: false },
  bounds: { showToModel: false }
};

/** Ids for every node, in walk order, as `n1`, `n2`, ... Made-up ids for tests only. */
export function testIds(nodes: readonly EnvironmentNode[]): Map<EnvironmentNode, string> {
  const ids = new Map<EnvironmentNode, string>();
  const walk = (list: readonly EnvironmentNode[]) => {
    for (const node of list) {
      ids.set(node, `n${ids.size + 1}`);
      walk(node.children ?? []);
    }
  };
  walk(nodes);
  return ids;
}

/** A list of `count` rows, each a row holding a label and a button. */
export function testRows(count: number): EnvironmentNode {
  return {
    ref: "list",
    attributes: { kind: "list" },
    children: Array.from({ length: count }, (_, i) => ({
      ref: `row${i}`,
      attributes: { kind: "row" },
      children: [
        { ref: `label${i}`, attributes: { kind: "text", label: `Entry number ${i}` } },
        { ref: `button${i}`, attributes: { kind: "button", label: "Open" }, actions: ["press"] }
      ]
    }))
  };
}
