// What one run's model was shown, held against the newest view: an id names
// only the node it was shown on, a range of a collapsed run can be asked for
// after any later view, and a run's maps go when the run does.

import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { EnvironmentRunViews } from "../index.ts";

const SCOPE = { projectId: "project.shop", flowId: "flow.shop" };

/** A made-up shop: a control's id comes from its text alone, and its label is weighted and shown. */
const SHOP: EnvironmentNodeRules = {
  environmentId: "shop",
  attributes: { text: { weight: 24, showToModel: true, modelFormat: "quoted" }, label: { weight: 20, showToModel: true }, code: { weight: 4 } },
  identity: { idFrom: ["text"] }
};
const addButton = (ref: string, label: string, code = "c-1"): EnvironmentNode => ({ ref, attributes: { text: "Add", label, code }, actions: ["press"] });
const view = (...nodes: EnvironmentNode[]): EnvironmentView => ({ nodes, settled: true });
const idOf = (text: string, words: string): string => {
  const id = /\[(n[a-z0-9]+)\]/u.exec(text.split("\n").find((line) => line.includes(words)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${text}`);
  return id;
};

/** Rows of one shape; two thousand of them collapse under the default allowance. */
const rows = (count: number, salt: string): EnvironmentNode[] => Array.from({ length: count }, (_, index) => ({ ref: `${salt}-${String(index)}`, attributes: { text: `Entry ${String(index)}`, label: "row" }, actions: ["press"] }));

describe("EnvironmentRunViews", () => {
  it("refuses an id whose node no longer reads as the node shown under it, and never names another target", () => {
    const views = new EnvironmentRunViews(SHOP);
    const shown = views.present(SCOPE, view(addButton("r-milk", "Milk")));
    const id = idOf(shown.text, "Milk");
    const resolved = views.resolve(SCOPE, view(addButton("r-bread", "Bread")), id, "press");
    expect(resolved).toMatchObject({ ok: false, code: "environment.node.changed" });
  });

  it("still resolves an id whose node changed only where the model was never shown", () => {
    const views = new EnvironmentRunViews(SHOP);
    const id = idOf(views.present(SCOPE, view(addButton("r-milk", "Milk"))).text, "Milk");
    const resolved = views.resolve(SCOPE, view(addButton("r-milk-2", "Milk", "c-2")), id, "press");
    expect(resolved).toMatchObject({ ok: true, node: { ref: "r-milk-2" } });
  });

  it("shows more of a collapsed run after an id was resolved against a newer view", () => {
    const views = new EnvironmentRunViews(SHOP);
    const first = views.present(SCOPE, view(...rows(2_000, "a")));
    const run = first.text.split("\n").find((line) => line.includes("similar entries shown"));
    const runId = /\[(run-n[a-z0-9]+)\]/u.exec(run ?? "")?.[1];
    expect(runId).toBeDefined();
    const id = idOf(first.text, '"Entry 0"');
    views.resolve(SCOPE, view(...rows(2_000, "b").slice(1)), id, "press");
    const more = views.showMore(SCOPE, { run: runId, startIndex: 1_990, endIndexExclusive: 1_992 });
    expect(more).toMatchObject({ ok: true, total: 2_000 });
    if (more.ok) expect(more.text).toContain('"Entry 1990"');
  });

  it("releases a run's maps when the run ends, and a later run starts with nothing shown", () => {
    const views = new EnvironmentRunViews(SHOP);
    const current = view(addButton("r-milk", "Milk"));
    const id = idOf(views.present(SCOPE, current).text, "Milk");
    views.release(SCOPE);
    expect(views.resolve(SCOPE, current, id, "press")).toMatchObject({ ok: false, code: "environment.node.not_shown" });
    views.release(SCOPE);
  });
});
