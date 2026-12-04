// The words a refusal quotes back to the model are whole while they fit the model-view allowance (t1131 finding 16).
import { describe, expect, it } from "vitest";
import { readAutomationStudioRouteCondition } from "../../../condition.ts";
import { automationStudioScriptBinding } from "../../../script-binding.ts";

describe("the words an authoring refusal quotes back", () => {
  const long = `field${"x".repeat(300)}`;

  it("t1131 finding 16: a route condition's path the model wrote is quoted whole, however long", () => {
    const reading = readAutomationStudioRouteCondition(`${long}.`);
    expect(reading.ok).toBe(false);
    expect(JSON.stringify(reading)).toContain(long);
  });

  it("t1131 finding 16: a row field the model wrote is quoted whole, however long", () => {
    const refused = automationStudioScriptBinding(`$row.${long} x`, undefined, { labelKeys: new Map(), elsewhere: () => false });
    expect(JSON.stringify(refused)).toContain(long);
  });
});
