import { describe, expect, it } from "vitest";
import type { EnvironmentNodeAttributes } from "../../../attributes/index.ts";
import { validateEnvironmentAttributes } from "../attributes.ts";
import { validateEnvironmentIdentity } from "../identity.ts";

const attributes = (over: EnvironmentNodeAttributes = {}): EnvironmentNodeAttributes => ({ label: { weight: 3, showToModel: true }, "covered-by": { showToModel: true, modelFormat: "node" }, ...over });
const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "accepted";
};

describe("an attribute that refers to another node", () => {
  it("is accepted without a weight, shown or not", () => {
    expect(validateEnvironmentAttributes(attributes())["covered-by"]).toEqual({ showToModel: true, modelFormat: "node" });
    expect(messageOf(() => validateEnvironmentAttributes(attributes({ inside: { modelFormat: "node", weight: 0 } })))).toBe("accepted");
  });

  it("is refused with a weight, since a ref is never compared", () => {
    expect(messageOf(() => validateEnvironmentAttributes(attributes({ "covered-by": { showToModel: true, modelFormat: "node", weight: 1 } })))).toMatch(/^environment\.invalid_weight: attribute covered-by /u);
  });

  it("is refused in idFrom, since a ref is never hashed", () => {
    expect(messageOf(() => validateEnvironmentIdentity({ idFrom: ["label", "covered-by"] }, attributes()))).toMatch(/^environment\.invalid_attribute: identity\.idFrom names covered-by/u);
    expect(messageOf(() => validateEnvironmentIdentity({ idFrom: ["label"] }, attributes()))).toBe("accepted");
  });
});
