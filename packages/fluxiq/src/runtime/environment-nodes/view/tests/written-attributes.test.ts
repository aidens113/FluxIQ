import { describe, expect, it } from "vitest";
import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { screenAutomationStudioLlmEvidence } from "../../../llm/harness/index.ts";
import { renderEnvironmentView } from "../render.ts";
import { ENVIRONMENT_VIEW_WITHHELD_VALUE } from "../screen/index.ts";
import { testIds } from "./support.ts";

const ATTRIBUTES: EnvironmentNodeAttributes = {
  kind: { showToModel: true, modelFormat: "value" },
  label: { showToModel: true, modelFormat: "quoted" },
  value: { showToModel: true },
  checked: { showToModel: true, modelFormat: "flag" },
  disabled: { showToModel: true, modelFormat: "flag" },
  key: { weight: 1, showToModel: false }
};
const render = (nodes: EnvironmentNode[], attributes = ATTRIBUTES) => renderEnvironmentView({ nodes, settled: true }, testIds(nodes), { attributes });

describe("the flag model format", () => {
  it("writes a true flag as its bare name and a false one as nothing", () => {
    const nodes: EnvironmentNode[] = [
      { ref: "a", attributes: { kind: "checkbox", label: "Gift wrap", checked: true, disabled: false }, actions: ["toggle"] },
      { ref: "b", attributes: { kind: "checkbox", label: "Express", checked: false, disabled: true }, actions: ["toggle"] }
    ];
    expect(render(nodes).text).toBe(['[n1] checkbox "Gift wrap" checked · toggle', '[n2] checkbox "Express" disabled · toggle'].join("\n"));
  });

  it("writes a flag whose value is not true or false as the named format does", () => {
    expect(render([{ ref: "a", attributes: { checked: "mixed" } }]).text).toBe('[n1] checked="mixed"');
    expect(render([{ ref: "a", attributes: { checked: 2 } }]).text).toBe("[n1] checked=2");
  });

  it("folds a node whose only shown attributes are false flags, as one with nothing to show", () => {
    const nodes: EnvironmentNode[] = [{ ref: "wrap", attributes: { checked: false, key: "k" }, children: [{ ref: "in", attributes: { kind: "button", label: "Go" }, actions: ["press"] }] }];
    const out = render(nodes);
    expect(out.text).toBe('[n2] button "Go" · press');
    expect(out.shown.has("n1")).toBe(false);
  });

  it("keeps checked and unchecked siblings in one run of repeated siblings", () => {
    const rows: EnvironmentNode[] = Array.from({ length: 60 }, (_, i) => ({ ref: `r${i}`, attributes: { kind: "checkbox", label: `Option number ${i}`, checked: i % 2 === 0 }, actions: ["toggle"] }));
    const out = renderEnvironmentView({ nodes: rows, settled: true }, testIds(rows), { attributes: ATTRIBUTES, tokenAllowance: 200 });
    expect(out.runs).toHaveLength(1);
    expect(out.runs[0]!.total).toBe(60);
  });
});

describe("the per-value screen", () => {
  // Made-up credential shapes, built at run time so no token-shaped literal sits in the source.
  const token = ["sk", "-", "z9y8x7w6v5u4t3s2r1q0p9o8"].join("");
  const card = ["5555", "5555", "5555", "4444"].join("-");

  it("withholds only the value shaped like a secret, so the rest of the view reaches the model and passes Core's pre-send screen", () => {
    const nodes: EnvironmentNode[] = [
      { ref: "a", attributes: { kind: "text", label: `Your key is ${token}` } },
      { ref: "b", attributes: { kind: "field", label: "Card", value: card }, actions: ["type"] },
      { ref: "c", attributes: { kind: "text", label: `Paid with ${card} today` } },
      { ref: "d", attributes: { kind: "button", label: "Continue" }, actions: ["press"] }
    ];
    const out = render(nodes);
    const marker = JSON.stringify(ENVIRONMENT_VIEW_WITHHELD_VALUE);
    expect(out.text).toBe([
      `[n1] text ${marker}`,
      `[n2] field "Card" value=${marker} · type`,
      `[n3] text "Paid with ${ENVIRONMENT_VIEW_WITHHELD_VALUE} today"`,
      '[n4] button "Continue" · press'
    ].join("\n"));
    expect(screenAutomationStudioLlmEvidence({ view: out.text }, []).secretShaped).toBe(false);
  });

  it("keeps what environment code receives unscreened: the screen is only on what the model reads", () => {
    const nodes: EnvironmentNode[] = [{ ref: "a", attributes: { kind: "text", label: token } }];
    expect(render(nodes).shown.get("n1")?.attributes.label).toBe(token);
  });
});
