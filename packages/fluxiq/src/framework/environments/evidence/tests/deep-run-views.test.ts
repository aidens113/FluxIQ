// A run's stored copy holds a view nested ten thousand deep without nesting itself, and reads it back whole.
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { environmentViewNodes, EnvironmentViewSession, renderEnvironmentView, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { deepEnvironmentView } from "../../../../runtime/environment-nodes/tests/deep-view.ts";
import { decodeEnvironmentRun, encodeEnvironmentRun, EnvironmentRunIds } from "../run-views/index.ts";

const RULES: EnvironmentNodeRules = { environmentId: "shop", attributes: { text: { weight: 24, showToModel: true, modelFormat: "quoted" } }, identity: { idFrom: ["text"] } };

/** The stored copy of a run whose view is `levels` deep, with a node beside each tenth level, as JSON text reads it back. */
function stored(levels: number) {
  const view = deepEnvironmentView(levels, (level) => ({ ref: `r-${level}`, attributes: { text: `Level ${level}` }, actions: ["press"], ...(level % 10 === 0 ? { hidden: true } : {}) }));
  const ids = new EnvironmentRunIds(RULES, new Uint8Array(32).fill(3));
  const idMap = ids.assign(view);
  const text = JSON.stringify(encodeEnvironmentRun({ ids, session: new EnvironmentViewSession({ attributes: RULES.attributes }), assigned: view, idMap, presented: view, presentedIds: idMap, showings: [], builds: new Set() }, RULES.attributes, 0));
  return { view, idMap, text, copy: JSON.parse(text) as { assigned: { nodes: { id: string; children?: number }[] } } };
}

describe("a run's stored copy", () => {
  it("reads a view ten thousand deep back as it was, each node with its id", () => {
    const { view, idMap, copy } = stored(10_000);
    const decoded = decodeEnvironmentRun(copy as unknown as JsonValue)!;
    expect(decoded.presented).toBe(decoded.assigned);
    const render = (of: typeof view, ids: typeof idMap): string => renderEnvironmentView(of, ids, { attributes: RULES.attributes, tokenAllowance: 10_000_000 }).text;
    expect(render(decoded.assigned.view, decoded.assigned.ids)).toBe(render(view, idMap));
    expect(environmentViewNodes(decoded.assigned.view)).toHaveLength(10_000);
  });

  it("is no deeper, and no longer a node, the deeper the view is", () => {
    const [short, long] = [stored(200), stored(2_000)];
    expect(long.text.length / short.text.length).toBeLessThan(12);
    let open = 0;
    let deepest = 0;
    for (const each of long.text) deepest = Math.max(deepest, (open += "[{".includes(each) ? 1 : "]}".includes(each) ? -1 : 0));
    expect(deepest).toBeLessThan(8);
  });

  it.each<[string, (nodes: { children?: unknown }[]) => void]>([
    ["says more nodes are beneath one than come", (nodes) => { nodes.at(-1)!.children = 1; }],
    ["says a count that is none", (nodes) => { nodes[0]!.children = -1; }],
    ["holds the nodes nested", (nodes) => { nodes[0]!.children = nodes.splice(1); }]
  ])("restores nothing where it %s", (_name, change) => {
    const { copy } = stored(5);
    change(copy.assigned.nodes);
    expect(decodeEnvironmentRun(copy as unknown as JsonValue)).toBeUndefined();
  });
});
