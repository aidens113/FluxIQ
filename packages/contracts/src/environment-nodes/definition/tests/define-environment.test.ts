import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineEnvironment, EnvironmentDefinitionError, environmentNodeId, type EnvironmentDefinition, type EnvironmentActions } from "../../index.ts";

const base = (): EnvironmentDefinition<EnvironmentActions> => ({
  id: "ledger",
  title: "Ledger",
  runtime: "ledger",
  attributes: { kind: { weight: 1, showToModel: true, modelFormat: "value" }, label: { weight: 3, showToModel: true, modelFormat: "quoted" }, area: { weight: 1 } },
  identity: { idFrom: ["kind", "label"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {
    post: { description: "Post an entry.", params: z.object({ row: environmentNodeId(), amount: z.number() }), lasting: "change" },
    read: { description: "Read the totals.", params: z.object({}), returns: "data" }
  },
  guidance: { instructions: "Work through the ledger." }
});

/** A value of the wrong kind, for the checks that refuse it. */
function wrong<T>(value: unknown): T {
  return value as T;
}

function codeOf(definition: EnvironmentDefinition<EnvironmentActions>): string {
  try {
    defineEnvironment(definition);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvironmentDefinitionError);
    return (error as Error).message.split(":")[0] ?? "";
  }
  return "none";
}

describe("defineEnvironment", () => {
  it("returns a frozen environment with defaults resolved", () => {
    const environment = defineEnvironment(base());
    expect(Object.isFrozen(environment)).toBe(true);
    expect(Object.isFrozen(environment.attributes)).toBe(true);
    expect(Object.isFrozen(environment.identity.idFrom)).toBe(true);
    expect(environment.words).toEqual({ view: "view", node: "item" });
    expect(environment.recording).toEqual({});
    expect(environment.result({ status: "succeeded", payload: { data: { total: 3 } } })).toEqual({ status: "succeeded", data: { total: 3 } });
    expect(environment.result({ status: "succeeded", payload: { view: { nodes: [], settled: true } } })).toEqual({
      status: "succeeded",
      view: { nodes: [], settled: true }
    });
  });

  it("keeps a given result and words", () => {
    const result = () => ({ status: "failed" as const });
    const environment = defineEnvironment({ ...base(), result, words: { view: "sheet", node: "cell" } });
    expect(environment.result).toBe(result);
    expect(environment.words).toEqual({ view: "sheet", node: "cell" });
  });

  it("does not freeze the caller's definition", () => {
    const definition = base();
    defineEnvironment(definition);
    expect(Object.isFrozen(definition.attributes)).toBe(false);
  });

  it("refuses a missing attributes, identity or actions part by name, not with a crash", () => {
    for (const part of ["attributes", "identity", "actions"] as const) {
      for (const value of [undefined, null, "x"]) {
        const definition = { ...base(), [part]: value } as unknown as EnvironmentDefinition<EnvironmentActions>;
        expect(() => defineEnvironment(definition)).toThrow(new RegExp(String.raw`^environment\.missing_${part}: ${part} is missing`, "u"));
      }
    }
  });

  it("refuses a runtime no FluxNode can name, and states the rule", () => {
    for (const runtime of ["ticket_kiosk", "Web", "1web", "a".repeat(33)]) {
      expect(() => defineEnvironment({ ...base(), runtime })).toThrow(/^environment\.invalid_runtime: .*1 to 32 of lowercase a-z, 0-9 and "-", starting with a letter/u);
    }
    expect(defineEnvironment({ ...base(), runtime: "ticket-kiosk" }).runtime).toBe("ticket-kiosk");
  });

  it("refuses each kind of mistake with its code", () => {
    expect(codeOf({ ...base(), id: "Ledger" })).toBe("environment.invalid_id");
    expect(codeOf({ ...base(), id: "led.ger" })).toBe("environment.invalid_id");
    expect(codeOf({ ...base(), title: " " })).toBe("environment.invalid_title");
    expect(codeOf({ ...base(), runtime: "" })).toBe("environment.invalid_runtime");
    expect(codeOf({ ...base(), identity: { idFrom: ["missing"] } })).toBe("environment.undeclared_id_attribute");
    expect(codeOf({ ...base(), identity: { idFrom: [] } })).toBe("environment.empty_id_from");
    expect(codeOf({ ...base(), identity: { idFrom: ["kind"], sameNodeAt: 2 } })).toBe("environment.invalid_threshold");
    expect(codeOf({ ...base(), attributes: { kind: { weight: -1 } } })).toBe("environment.invalid_weight");
    expect(codeOf({ ...base(), attributes: { kind: { weight: Number.NaN } } })).toBe("environment.invalid_weight");
    expect(codeOf({ ...base(), attributes: { kind: { compare: wrong("fuzzy") } } })).toBe("environment.invalid_compare");
    expect(codeOf({ ...base(), attributes: { kind: { modelFormat: wrong("bare") } } })).toBe("environment.invalid_model_format");
    expect(codeOf({ ...base(), attributes: { kind: { showToModel: wrong("yes") } } })).toBe("environment.invalid_attribute");
    expect(defineEnvironment({ ...base(), attributes: { ...base().attributes, internal: { showToModel: false } } }).attributes.internal).toEqual({ showToModel: false });
    expect(codeOf({ ...base(), guidance: { instructions: "" } })).toBe("environment.invalid_guidance");
    expect(codeOf({ ...base(), words: { view: "", node: "cell" } })).toBe("environment.invalid_words");
    expect(codeOf({ ...base(), scope: { allows: wrong("yes") } })).toBe("environment.invalid_scope");
  });

  it("refuses bad actions", () => {
    const withAction = (action: object, name = "post") => ({ ...base(), actions: { [name]: action } }) as unknown as EnvironmentDefinition<EnvironmentActions>;
    const params = z.object({});
    expect(codeOf(withAction({ description: "x", params }, "Post"))).toBe("environment.invalid_action_name");
    expect(codeOf(withAction({ description: "x", params }, "post.it"))).toBe("environment.invalid_action_name");
    expect(codeOf(withAction({ description: "", params }))).toBe("environment.invalid_action");
    expect(codeOf(withAction({ description: "x", params: z.string() }))).toBe("environment.invalid_params");
    expect(codeOf(withAction({ description: "x", params: { shape: {} } }))).toBe("environment.invalid_params");
    const records = z.object({ recordOutput: z.string() });
    expect(codeOf(withAction({ description: "x", params: records, returns: "data" }))).toBe("environment.invalid_params");
    expect(codeOf(withAction({ description: "x", params: records }))).not.toBe("environment.invalid_params");
    expect(codeOf(withAction({ description: "x", params, returns: "bogus" }))).toBe("environment.invalid_returns");
    expect(codeOf(withAction({ description: "x", params, lasting: "burn" }))).toBe("environment.invalid_lasting");
    expect(codeOf(withAction({ description: "x", params, speculative: "yes" }))).toBe("environment.invalid_action");
    expect(defineEnvironment(withAction({ description: "x", params, speculative: true })).actions.post?.speculative).toBe(true);
    expect(codeOf(withAction({ description: "x", params, repeatable: "yes" }))).toBe("environment.invalid_action");
    expect(defineEnvironment(withAction({ description: "x", params, repeatable: true })).actions.post?.repeatable).toBe(true);
    expect(defineEnvironment(withAction({ description: "x", params, repeatable: false })).actions.post?.repeatable).toBe(false);
    for (const badTimeout of ["5000", 999, 300_001, 1_500.5, Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
      expect(codeOf(withAction({ description: "x", params, timeoutMs: badTimeout })), String(badTimeout)).toBe("environment.invalid_action");
    }
    expect(defineEnvironment(withAction({ description: "x", params, timeoutMs: 1_000 })).actions.post?.timeoutMs).toBe(1_000);
    expect(defineEnvironment(withAction({ description: "x", params, timeoutMs: 300_000 })).actions.post?.timeoutMs).toBe(300_000);
    expect(codeOf(withAction({ description: "x", params: z.object({ when: z.date() }) }))).toBe("environment.unsupported_param");
  });
});
