import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineEnvironment, EnvironmentDefinitionError, requireEnvironment } from "../../index.ts";

const made = () =>
  defineEnvironment({
    id: "ledger",
    title: "Ledger",
    runtime: "ledger",
    attributes: { label: { weight: 1, showToModel: true } },
    identity: { idFrom: ["label"] },
    actions: { read: { description: "Read.", params: z.object({}), returns: "data" } },
    guidance: { instructions: "Work through the ledger." }
  });

function refusal(value: unknown): EnvironmentDefinitionError {
  try {
    requireEnvironment(value, "createEnvironmentClient");
  } catch (error) {
    expect(error).toBeInstanceOf(EnvironmentDefinitionError);
    return error as EnvironmentDefinitionError;
  }
  throw new Error("was not refused");
}

describe("requireEnvironment", () => {
  it("returns an environment made by defineEnvironment unchanged", () => {
    const environment = made();
    expect(requireEnvironment(environment, "createEnvironmentClient")).toBe(environment);
  });

  it("names the caller, defineEnvironment and every missing part of a plain object", () => {
    const error = refusal({ id: "kiosk", runtime: "kiosk" });
    expect(error.code).toBe("environment.not_defined");
    for (const word of ["createEnvironmentClient", "defineEnvironment", "title", "attributes", "identity", "actions"]) expect(error.message).toContain(word);
    const noActions = refusal({ id: "kiosk", runtime: "kiosk", title: "Kiosk" }).message;
    expect(noActions).toContain("attributes");
    expect(noActions).toContain("actions");
    expect(noActions).toMatch(/its attributes, identity, actions/u);
  });

  it("refuses values that are not objects in words", () => {
    for (const value of [undefined, null, "kiosk", 3, []]) expect(refusal(value).message).toContain("defineEnvironment");
  });
});
