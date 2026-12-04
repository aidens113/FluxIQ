import { describe, expect, it } from "vitest";
import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { EnvironmentViewSession, renderEnvironmentView } from "../index.ts";
import { TEST_ATTRIBUTES, testIds } from "./support.ts";

/** A screen with a visible button, a hidden menu holding two entries, and a hidden wrapper with nothing to show around one control. */
function screen(): EnvironmentNode[] {
  return [
    { ref: "save", attributes: { kind: "button", label: "Save" }, actions: ["press"] },
    {
      ref: "menu-ref-marker",
      hidden: true,
      attributes: { kind: "menu", label: "More", key: "never-shown-marker" },
      children: [
        { ref: "export", attributes: { kind: "item", label: "Export" }, actions: ["press"] },
        { ref: "archive", attributes: { kind: "item", label: "Archive" }, actions: ["press"] }
      ]
    },
    { ref: "wrap", hidden: true, attributes: { key: "w" }, children: [{ ref: "undo", attributes: { kind: "button", label: "Undo" }, actions: ["press"] }] }
  ];
}

describe("hidden nodes", () => {
  it("are left out with everything beneath them, although they have ids", () => {
    const nodes = screen();
    const ids = testIds(nodes);
    const out = renderEnvironmentView({ nodes, settled: true }, ids, { attributes: TEST_ATTRIBUTES });
    expect(out.text).toBe('[n1] button "Save" · press');
    expect([...out.shown.keys()]).toEqual(["n1"]);
    expect(ids.size).toBe(6);
  });

  it("do not resolve, and the refusal names no way to see them", () => {
    const nodes = screen();
    const session = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES });
    session.update({ nodes, settled: true }, testIds(nodes));
    const refused = session.resolve("n3", () => "current", "press");
    expect(refused).toMatchObject({ ok: false, code: "environment.node.not_shown" });
    if (!refused.ok) expect(refused.message).not.toContain("full");
  });

  it("never change what the rest of the view shows, nor a range of it", () => {
    const row = (ref: string, hidden = false): EnvironmentNode => ({ ref, attributes: { kind: "row", label: `Entry ${ref}` }, actions: ["open"], ...(hidden ? { hidden: true as const } : {}) });
    const among = Array.from({ length: 90 }, (_, i) => [row(`v${i}`), ...(i % 7 === 0 ? [row(`h${i}`, true)] : [])]).flat();
    const ids = testIds(among);
    const seen = among.filter((node) => node.hidden !== true);
    for (const tokenAllowance of [150, 400, 1_000_000]) {
      const read = (nodes: EnvironmentNode[]) => {
        const session = new EnvironmentViewSession({ attributes: TEST_ATTRIBUTES, tokenAllowance });
        const out = session.update({ nodes, settled: true }, ids);
        return { lines: out.lines, ranges: out.runs.map((run) => session.showMore({ run: run.id, startIndex: 0, endIndexExclusive: run.total })) };
      };
      expect(read(among)).toEqual(read(seen));
    }
  });
});
