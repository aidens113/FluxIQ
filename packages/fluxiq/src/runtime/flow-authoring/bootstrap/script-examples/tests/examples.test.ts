import { describe, expect, it } from "vitest";
import { assertAutomationStudioFlowScriptExamples } from "../index.ts";

describe("client flow script examples", () => {

  it.each([
    null, [], "text", {}, { version: "V1" }, { version: "" }, { version: "v".repeat(65) },
    { version: "v1", extra: [] }, { version: "v1", act: undefined }, { version: "v1", act: "text" },
    { version: "v1", act: [1] }, { version: "v1", act: ["\t"] }, { version: "v1", act: ["\r"] },
    { version: "v1", act: ["\u0085"] }, { version: "v1", act: ["\u001b"] },
    { version: "v1", act: new Array(1) }, { version: "v1", act: Array(4097).fill("") }
  ])("rejects malformed authored metadata %j", (value) => {
    expect(() => assertAutomationStudioFlowScriptExamples(value, "archive")).toThrow(/flow script examples/u);
  });

  it("rejects getters and unknown keys without invoking getters", () => {
    const getter = () => { throw new Error("getter executed"); };
    const top = Object.defineProperty({ version: "v1" }, "act", { get: getter });
    expect(() => assertAutomationStudioFlowScriptExamples(top, "archive")).toThrow(/data field/u);
    const lines = Object.defineProperty([""], "0", { get: getter });
    expect(() => assertAutomationStudioFlowScriptExamples({ version: "v1", act: lines }, "archive")).toThrow(/data field/u);
    const extra = Object.assign(["line"], { hidden: "extra" });
    expect(() => assertAutomationStudioFlowScriptExamples({ version: "v1", act: extra }, "archive")).toThrow(/contiguous/u);
    expect(() => assertAutomationStudioFlowScriptExamples({ version: "v1", [Symbol("extra")]: [] }, "archive")).toThrow(/unknown/u);
  });

  it("bounds total UTF-8 authored bytes across sections and never truncates", () => {
    const accepted = "x".repeat(65534);
    expect(assertAutomationStudioFlowScriptExamples({ version: "v1", act: [accepted] }, "archive").act).toEqual([accepted]);
    expect(() => assertAutomationStudioFlowScriptExamples({ version: "v1", act: [accepted], loop: ["x"] }, "archive")).toThrow(/65536-byte limit/u);
    expect(() => assertAutomationStudioFlowScriptExamples({ version: "v1", act: ["é".repeat(32768)] }, "archive")).toThrow(/65536-byte limit/u);
  });
});

it.each(["v1\n", "v1\r\n", "v1\u2028", "v1\u2029", "v".repeat(65)])("refuses a revision with a final separator or excess length: %j", (version) => {
  expect(() => assertAutomationStudioFlowScriptExamples({ version }, "archive")).toThrow(/version/u);
});
