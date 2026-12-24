import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FLUXNODE_ACT_CLASSES } from "../../../fluxnode/spec/index.ts";
import {
  defineEnvironment,
  EnvironmentDefinitionError,
  environmentNodeId,
  isAttributeExposedToReasoner,
  type EnvironmentAction,
  type EnvironmentActions,
  type EnvironmentDefinition
} from "../../index.ts";

const base = (): EnvironmentDefinition<EnvironmentActions> => ({
  id: "ledger",
  title: "Ledger",
  runtime: "ledger",
  attributes: {
    kind: { weight: 1, showToModel: true, modelFormat: "value" },
    label: { weight: 3, showToModel: true, modelFormat: "quoted" },
    internalCode: { showToModel: false }
  },
  identity: { idFrom: ["kind", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    inspect: { description: "Inspect a row.", params: z.object({ row: environmentNodeId() }), returns: "data" },
    post: { description: "Post an entry.", params: z.object({ row: environmentNodeId() }), lasting: "change" }
  },
  guidance: { instructions: "Work through the ledger." }
});

function codeOf(definition: EnvironmentDefinition<EnvironmentActions>): string {
  try {
    defineEnvironment(definition);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvironmentDefinitionError);
    return (error as Error).message.split(":")[0] ?? "";
  }
  return "none";
}

describe("defineEnvironment reasoner flags", () => {
  it("accepts boolean exposeToReasoner and defaults omitted attributes to exposed", () => {
    const environment = defineEnvironment({
      ...base(),
      attributes: {
        ...base().attributes,
        explicitlyExposed: { showToModel: false, exposeToReasoner: true },
        hiddenFromReasoner: { showToModel: true, exposeToReasoner: false }
      }
    });
    expect(isAttributeExposedToReasoner(environment.attributes.internalCode!)).toBe(true);
    expect(environment.attributes.explicitlyExposed?.exposeToReasoner).toBe(true);
    expect(isAttributeExposedToReasoner(environment.attributes.explicitlyExposed!)).toBe(true);
    expect(environment.attributes.hiddenFromReasoner?.exposeToReasoner).toBe(false);
    expect(isAttributeExposedToReasoner(environment.attributes.hiddenFromReasoner!)).toBe(false);
  });

  it("refuses non-boolean exposeToReasoner values on attributes", () => {
    for (const invalid of ["yes", "false", 1, 0, null]) {
      const definition = {
        ...base(),
        attributes: {
          ...base().attributes,
          badFlag: { exposeToReasoner: invalid }
        }
      } as unknown as EnvironmentDefinition<EnvironmentActions>;
      expect(codeOf(definition), String(invalid)).toBe("environment.invalid_attribute");
    }
  });

  it("accepts explorable on non-lasting actions and defaults omitted explorable to falsey/undefined", () => {
    const environment = defineEnvironment({
      ...base(),
      actions: {
        inspect: { description: "Inspect a row.", params: z.object({}), explorable: true },
        peek: { description: "Peek at a row.", params: z.object({}), explorable: false },
        read: { description: "Read totals.", params: z.object({}), returns: "data" },
        post: { description: "Post an entry.", params: z.object({}), lasting: "change", explorable: false }
      }
    });
    expect(environment.actions.inspect?.explorable).toBe(true);
    expect(environment.actions.peek?.explorable).toBe(false);
    const readAction: EnvironmentAction | undefined = environment.actions.read;
    expect(readAction?.explorable).toBeUndefined();
    expect(environment.actions.post?.explorable).toBe(false);
  });

  it("refuses non-boolean explorable values on actions", () => {
    for (const invalid of ["yes", "true", 1, 0, null]) {
      const definition = {
        ...base(),
        actions: {
          inspect: { description: "Inspect.", params: z.object({}), explorable: invalid }
        }
      } as unknown as EnvironmentDefinition<EnvironmentActions>;
      expect(codeOf(definition), String(invalid)).toBe("environment.invalid_action");
    }
  });

  it("fails closed when an action is both explorable and lasting", () => {
    for (const lasting of FLUXNODE_ACT_CLASSES) {
      const definition: EnvironmentDefinition<EnvironmentActions> = {
        ...base(),
        actions: {
          mutate: { description: "Mutate state.", params: z.object({}), lasting, explorable: true }
        }
      };
      expect(codeOf(definition), lasting).toBe("environment.invalid_action");
    }
  });
});
