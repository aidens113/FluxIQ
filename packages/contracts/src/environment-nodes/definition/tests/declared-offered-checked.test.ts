// What an action says of itself beyond its parameters (what it declares, where it is offered, what it reads), what an
// attribute says of a state, and the hooks a definition may carry: each mistake refused where the environment is defined.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineEnvironment, environmentNodeAttributesSchema, environmentNodeId, type EnvironmentActions, type EnvironmentDefinition } from "../../index.ts";

const params = z.object({ target: environmentNodeId(), submit: z.boolean().optional(), note: z.string().optional() });

function definition(over: Partial<EnvironmentDefinition<EnvironmentActions>> = {}): EnvironmentDefinition<EnvironmentActions> {
  return {
    id: "ledger",
    title: "Ledger",
    runtime: "ledger",
    attributes: { kind: { weight: 1 }, label: { weight: 3 }, ticked: { showToModel: true, modelFormat: "flag", state: "chosen" }, total: { showToModel: true, state: true } },
    identity: { idFrom: ["kind", "label"] },
    actions: {},
    guidance: { instructions: "Work through the ledger." },
    ...over
  };
}

function codeOf(over: Partial<EnvironmentDefinition<EnvironmentActions>>): string {
  try {
    defineEnvironment(definition(over));
  } catch (error) {
    return (error as Error).message.split(":")[0] ?? "";
  }
  return "none";
}

/** One action named `act`, whatever shape a careless definition gives it. */
const withAction = (action: object) => codeOf({ actions: { act: action } as unknown as EnvironmentActions });

describe("an action's consequences", () => {
  it("is declared always, or when one of its own boolean parameters is true", () => {
    expect(withAction({ description: "x", params, consequences: "declared" })).toBe("none");
    expect(withAction({ description: "x", params, consequences: { declaredWhen: "submit" } })).toBe("none");
    expect(withAction({ description: "x", params, consequences: "maybe" })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, consequences: { declaredWhen: "note" } })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, consequences: { declaredWhen: "missing" } })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, consequences: { declaredWhen: "submit", also: "note" } })).toBe("environment.invalid_action");
  });
});

describe("an action offered on every shown node", () => {
  it("only observes", () => {
    expect(withAction({ description: "x", params, returns: "data", offeredOn: "shown" })).toBe("none");
    expect(withAction({ description: "x", params, offeredOn: "shown" })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, returns: "view", offeredOn: "shown" })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, returns: "data", lasting: "send", offeredOn: "shown" })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, returns: "data", consequences: "declared", offeredOn: "shown" })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, returns: "data", offeredOn: "all" })).toBe("environment.invalid_action");
  });
});

describe("what an action reads", () => {
  it("is declared attributes, on an action that returns data", () => {
    expect(withAction({ description: "x", params, returns: "data", reads: ["label"] })).toBe("none");
    expect(withAction({ description: "x", params, reads: ["label"] })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, returns: "data", reads: [] })).toBe("environment.invalid_action");
    expect(withAction({ description: "x", params, returns: "data", reads: ["missing"] })).toBe("environment.invalid_action");
  });
});

describe("a state", () => {
  it("never counts toward identity", () => {
    expect(codeOf({ attributes: { kind: {}, label: { state: true, weight: 2 } } })).toBe("environment.invalid_weight");
    expect(codeOf({ attributes: { kind: {}, label: { state: "chosen" } } })).toBe("environment.invalid_attribute");
    expect(codeOf({ attributes: { kind: {}, label: {}, other: { state: "on" as unknown as true } } })).toBe("environment.invalid_attribute");
    expect(defineEnvironment(definition()).attributes.ticked).toMatchObject({ state: "chosen" });
  });

  it("is kept by the attributes schema, which refuses one with a weight", () => {
    expect(environmentNodeAttributesSchema.parse({ ticked: { state: "chosen" } })).toEqual({ ticked: { state: "chosen" } });
    expect(environmentNodeAttributesSchema.safeParse({ total: { state: true, weight: 1 } }).success).toBe(false);
  });
});

describe("a definition's hooks", () => {
  it("keeps the call check and the start reading, and refuses a start reading that is no function", () => {
    const check = () => "no" as const;
    const atStart = () => true;
    const environment = defineEnvironment(definition({ check, scope: { atStart } }));
    expect(environment.check).toBe(check);
    expect(environment.scope?.atStart).toBe(atStart);
    expect(codeOf({ scope: { atStart: "yes" as unknown as () => boolean } })).toBe("environment.invalid_scope");
  });
});
