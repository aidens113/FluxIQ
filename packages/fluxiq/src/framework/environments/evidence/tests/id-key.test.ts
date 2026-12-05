// The key a registration's ids are minted under: its own, kept out of sight,
// and the same for every run of that registration.

import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { EnvironmentRunViews } from "../index.ts";

const RULES: EnvironmentNodeRules = {
  environmentId: "shop",
  attributes: { code: { weight: 10, compare: "exact", showToModel: false }, text: { weight: 24, showToModel: true, modelFormat: "quoted" } },
  identity: { idFrom: ["code"] }
};
const nodes = (): EnvironmentNode[] => ["0001", "0002", "0003", "0004"].map((code) => ({ ref: `r-${code}`, attributes: { code, text: `Item ${code}` }, actions: ["press"] }));
const view = (): EnvironmentView => ({ nodes: nodes(), settled: true });
const ids = (text: string) => [...text.matchAll(/\[(n[a-z2-7]+)\]/gu)].map((match) => match[1]);

describe("the id key of a registration", () => {
  it("mints the same ids in every run of one registration, and other ids in another registration", () => {
    const views = new EnvironmentRunViews(RULES);
    const first = ids(views.present({ projectId: "p", flowId: "a" }, view()).text);
    const otherFlow = ids(views.present({ projectId: "p", flowId: "b" }, view()).text);
    views.release({ projectId: "p", flowId: "a" });
    const again = ids(views.present({ projectId: "p", flowId: "a" }, view()).text);
    expect(first).toHaveLength(4);
    expect(otherFlow).toEqual(first);
    expect(again).toEqual(first);
    const elsewhere = ids(new EnvironmentRunViews(RULES).present({ projectId: "p", flowId: "a" }, view()).text);
    expect(elsewhere).toHaveLength(4);
    elsewhere.forEach((id, index) => expect(id).not.toBe(first[index]));
  });

  it("never shows its key when written out or inspected", () => {
    const views = new EnvironmentRunViews(RULES);
    views.present({ projectId: "p", flowId: "a" }, view());
    const shown = `${JSON.stringify(views)}\n${inspect(views, { showHidden: true, depth: 8, maxArrayLength: 10_000 })}`;
    expect(shown).not.toMatch(/Uint8Array|Buffer|idKey|#key/u);
  });
});
