import { describe, expect, it } from "vitest";
import { screenAutomationStudioLlmEvidence } from "../../../../llm/harness/index.ts";
import { ENVIRONMENT_VIEW_WITHHELD_VALUE, screenedEnvironmentViewText, screenedEnvironmentViewValue } from "../index.ts";

// Made-up credential shapes, built at run time so no token-shaped literal sits in the source.
const TOKEN = ["sk", "-", "a1b2c3d4e5f6g7h8i9j0k1l2"].join("");
const CARD = ["4111", "1111", "1111", "1111"].join(" ");

describe("screenedEnvironmentViewText", () => {
  it("withholds a credential-shaped string whole and leaves ordinary text as it was", () => {
    expect(screenedEnvironmentViewText(`key ${TOKEN}`)).toBe(ENVIRONMENT_VIEW_WITHHELD_VALUE);
    expect(screenedEnvironmentViewText("Order 112-5550123-4567890 shipped")).toBe("Order 112-5550123-4567890 shipped");
    expect(screenedEnvironmentViewText("task-list")).toBe("task-list");
  });

  it("withholds a card number where it stands and keeps the words around it", () => {
    expect(screenedEnvironmentViewText(`Card ${CARD} on file`)).toBe(`Card ${ENVIRONMENT_VIEW_WITHHELD_VALUE} on file`);
  });

  it("leaves nothing Core's pre-send screen would refuse", () => {
    for (const text of [`key ${TOKEN}`, `Card ${CARD} on file`]) expect(screenAutomationStudioLlmEvidence(screenedEnvironmentViewText(text), []).secretShaped).toBe(false);
  });
});

describe("screenedEnvironmentViewValue", () => {
  it("screens each string of a list and each key and value of a map", () => {
    expect(screenedEnvironmentViewValue(["ok", TOKEN])).toEqual(["ok", ENVIRONMENT_VIEW_WITHHELD_VALUE]);
    expect(screenedEnvironmentViewValue({ note: `pay ${CARD}`, [TOKEN]: "x" })).toEqual({ note: `pay ${ENVIRONMENT_VIEW_WITHHELD_VALUE}`, [ENVIRONMENT_VIEW_WITHHELD_VALUE]: "x" });
  });

  it("withholds a number that reads as a card number, and keeps other numbers, flags and boxes", () => {
    expect(screenedEnvironmentViewValue(Number(CARD.replace(/ /gu, "")))).toBe(ENVIRONMENT_VIEW_WITHHELD_VALUE);
    expect(screenedEnvironmentViewValue(1727712000000)).toBe(1727712000000);
    expect(screenedEnvironmentViewValue(true)).toBe(true);
    const box = { x: 1, y: 2, width: 3, height: 4 };
    expect(screenedEnvironmentViewValue(box)).toBe(box);
  });

  it("gives back the same list or map when it holds nothing to screen", () => {
    const list = ["a", "b"];
    const map = { a: "b" };
    expect(screenedEnvironmentViewValue(list)).toBe(list);
    expect(screenedEnvironmentViewValue(map)).toBe(map);
  });
});
