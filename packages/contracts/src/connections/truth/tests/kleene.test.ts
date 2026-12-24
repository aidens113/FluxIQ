import { describe, expect, it } from "vitest";
import {
  TRUTH_VALUES,
  k3And,
  k3AndAll,
  k3Not,
  k3Or,
  k3OrAll,
  truthValueSchema,
  type TruthValue
} from "../index.ts";

describe("Kleene strong K3 truth logic", () => {
  it("parses valid truth values and rejects invalid ones", () => {
    for (const value of TRUTH_VALUES) {
      expect(truthValueSchema.parse(value)).toBe(value);
    }
    expect(truthValueSchema.safeParse("maybe").success).toBe(false);
    expect(truthValueSchema.safeParse(true).success).toBe(false);
  });

  it("evaluates k3Not across all three values", () => {
    expect(k3Not("true")).toBe("false");
    expect(k3Not("false")).toBe("true");
    expect(k3Not("unknown")).toBe("unknown");
  });

  it("evaluates full 3x3 k3And truth table", () => {
    const cases: readonly [TruthValue, TruthValue, TruthValue][] = [
      ["true", "true", "true"],
      ["true", "unknown", "unknown"],
      ["true", "false", "false"],
      ["unknown", "true", "unknown"],
      ["unknown", "unknown", "unknown"],
      ["unknown", "false", "false"],
      ["false", "true", "false"],
      ["false", "unknown", "false"],
      ["false", "false", "false"]
    ];
    for (const [left, right, expected] of cases) {
      expect(k3And(left, right)).toBe(expected);
    }
  });

  it("evaluates full 3x3 k3Or truth table", () => {
    const cases: readonly [TruthValue, TruthValue, TruthValue][] = [
      ["true", "true", "true"],
      ["true", "unknown", "true"],
      ["true", "false", "true"],
      ["unknown", "true", "true"],
      ["unknown", "unknown", "unknown"],
      ["unknown", "false", "unknown"],
      ["false", "true", "true"],
      ["false", "unknown", "unknown"],
      ["false", "false", "false"]
    ];
    for (const [left, right, expected] of cases) {
      expect(k3Or(left, right)).toBe(expected);
    }
  });

  it("satisfies De Morgan laws and fold identities", () => {
    for (const left of TRUTH_VALUES) {
      for (const right of TRUTH_VALUES) {
        expect(k3Not(k3And(left, right))).toBe(k3Or(k3Not(left), k3Not(right)));
        expect(k3Not(k3Or(left, right))).toBe(k3And(k3Not(left), k3Not(right)));
      }
    }
    expect(k3AndAll([])).toBe("true");
    expect(k3AndAll(["true", "unknown", "true"])).toBe("unknown");
    expect(k3AndAll(["true", "unknown", "false"])).toBe("false");
    expect(k3OrAll([])).toBe("false");
    expect(k3OrAll(["false", "unknown", "false"])).toBe("unknown");
    expect(k3OrAll(["false", "unknown", "true"])).toBe("true");
  });
});
