import { describe, expect, it } from "vitest";
import { compareEnvironmentNodeAttribute, ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION } from "../index.ts";

describe("compareEnvironmentNodeAttribute", () => {
  it("exact: the same identifier is 1, a different one contradicts, case and spacing aside", () => {
    expect(compareEnvironmentNodeAttribute("exact", "Order-42", " order-42 ")).toBe(1);
    expect(compareEnvironmentNodeAttribute("exact", "order-42", "order-43")).toBe(CALIBRATION.exact.contradicted);
    expect(compareEnvironmentNodeAttribute("exact", 42, "42")).toBe(1);
  });

  it("loose: the same kind is 1, a different one counts against more mildly", () => {
    expect(compareEnvironmentNodeAttribute("loose", "Button", "button")).toBe(1);
    expect(compareEnvironmentNodeAttribute("loose", "button", "switch")).toBe(CALIBRATION.loose.against);
  });

  it("text: equality, containment, word overlap, and low overlap counting against", () => {
    expect(compareEnvironmentNodeAttribute("text", "Send  Message", "send message")).toBe(1);
    expect(compareEnvironmentNodeAttribute("text", "Send", "Send message")).toBe(CALIBRATION.text.containment);
    expect(compareEnvironmentNodeAttribute("text", "save draft now", "save draft later")).toBe(0.5);
    expect(compareEnvironmentNodeAttribute("text", "save draft", "delete account")).toBe(CALIBRATION.text.against);
  });

  it("path: equality, segment overlap, and low overlap counting against", () => {
    expect(compareEnvironmentNodeAttribute("path", "root/list/row[2]/action", "root/list/row[2]/action")).toBe(1);
    expect(compareEnvironmentNodeAttribute("path", "root/list/row[2]/action", "root/list/row[3]/action")).toBeCloseTo(3 / 5, 10);
    expect(compareEnvironmentNodeAttribute("path", "root/list/row/action", "menu/settings/panel")).toBe(CALIBRATION.path.against);
  });

  it("path: splits at whitespace, slash and dot unless the attribute declares its own separators", () => {
    expect(CALIBRATION.path.separators).toBe("/.");
    expect(compareEnvironmentNodeAttribute("path", "a.b/c", "c b a")).toBe(1);
    expect(compareEnvironmentNodeAttribute("path", "main > ul > li:nth-child(2) > button", "main > ul > li:nth-child(3) > button")).toBeCloseTo(4 / 6, 10);
    const declared = ">[]():=";
    expect(compareEnvironmentNodeAttribute("path", "main > ul > li:nth-child(2) > button", "main > ul > li:nth-child(3) > button", declared)).toBeCloseTo(5 / 7, 10);
    expect(compareEnvironmentNodeAttribute("path", "root/list/row[2]/action", "root/list/row[3]/action", "/[]")).toBeCloseTo(4 / 6, 10);
  });

  it("path: a declared separator is taken literally, whatever it means in a pattern", () => {
    expect(compareEnvironmentNodeAttribute("path", "a^b-c]d\\e", "e|d|c|b|a", "^-]\\")).toBe(CALIBRATION.path.against);
    expect(compareEnvironmentNodeAttribute("path", "a^b-c]d\\e", "e^d-c]b\\a", "^-]\\")).toBe(1);
    expect(compareEnvironmentNodeAttribute("path", "a.b", "b.a", "")).toBe(CALIBRATION.path.against);
  });

  it("set: overlap of two lists, low overlap counting against, a text read as a list", () => {
    expect(compareEnvironmentNodeAttribute("set", ["primary", "large"], ["Large", "primary"])).toBe(1);
    expect(compareEnvironmentNodeAttribute("set", ["primary", "large"], ["primary", "small"])).toBeCloseTo(1 / 3, 10);
    expect(compareEnvironmentNodeAttribute("set", ["primary"], ["secondary", "small"])).toBe(CALIBRATION.set.against);
    expect(compareEnvironmentNodeAttribute("set", "primary large", ["large", "primary"])).toBe(1);
  });

  it("pairs: the share of saved pairs the candidate carries", () => {
    expect(compareEnvironmentNodeAttribute("pairs", { kind: "submit", group: "a" }, { kind: "Submit", group: "b" })).toBe(0.5);
    expect(compareEnvironmentNodeAttribute("pairs", { kind: "submit" }, { kind: "submit", other: "x" })).toBe(1);
    expect(compareEnvironmentNodeAttribute("pairs", { kind: "submit" }, { other: "x" })).toBe(0);
  });

  it("bounds: closeness of position and size", () => {
    const box = { x: 0, y: 0, width: 100, height: 40 };
    expect(compareEnvironmentNodeAttribute("bounds", box, box)).toBe(1);
    const moved = compareEnvironmentNodeAttribute("bounds", box, { ...box, x: 50 });
    expect(moved).toBeCloseTo((1 - 50 / Math.hypot(100, 40)) * 0.7 + 0.3, 10);
    expect(compareEnvironmentNodeAttribute("bounds", box, { x: 1_000, y: 1_000, width: 10, height: 4 })).toBeCloseTo(0.003, 10);
  });

  it("adds nothing when either side is missing, blank, or of a shape the kind cannot read", () => {
    for (const compare of ["exact", "loose", "text", "path", "set", "pairs", "bounds"] as const) {
      expect(compareEnvironmentNodeAttribute(compare, undefined, "a")).toBeNull();
      expect(compareEnvironmentNodeAttribute(compare, "a", undefined)).toBeNull();
    }
    expect(compareEnvironmentNodeAttribute("text", "   ", "a")).toBeNull();
    expect(compareEnvironmentNodeAttribute("set", [], ["a"])).toBeNull();
    expect(compareEnvironmentNodeAttribute("pairs", { kind: " " }, { kind: "a" })).toBeNull();
    expect(compareEnvironmentNodeAttribute("bounds", "0,0,10,10", { x: 0, y: 0, width: 10, height: 10 })).toBeNull();
    expect(compareEnvironmentNodeAttribute("text", { x: 0, y: 0, width: 1, height: 1 }, "a")).toBeNull();
  });
});
