import { describe, expect, it, vi } from "vitest";
import { goalSpecSchema, type GoalSpec } from "@fluxiq/contracts/connections";
import {
  compileGoalWithGrammar,
  computeGoalCacheKey,
  computeInputSchemaSignature,
  createCachedGoalCompiler,
  normalizeGoalText
} from "../index.ts";

describe("goal-compiler cache key", () => {
  it("normalizes whitespace and canonicalizes input schema key order deterministically", () => {
    expect(normalizeGoalText("  Buy   cheapest \n available {item}  ")).toBe(
      "Buy cheapest available {item}"
    );

    const schemaA = {
      type: "object",
      properties: {
        item: { type: "string" },
        budget: { type: "number" }
      },
      required: ["item"]
    } as const;

    const schemaB = {
      required: ["item"],
      properties: {
        budget: { type: "number" },
        item: { type: "string" }
      },
      type: "object"
    } as const;

    const hashA = computeGoalCacheKey("Buy   cheapest {item}", schemaA);
    const hashB = computeGoalCacheKey("  Buy cheapest {item} ", schemaB);
    const hashFromSig = computeGoalCacheKey(
      "Buy cheapest {item}",
      computeInputSchemaSignature(schemaA)
    );

    expect(hashA).toMatch(/^[a-f0-9]{64}$/u);
    expect(hashA).toBe(hashB);
    expect(hashA).toBe(hashFromSig);

    const differentSchemaHash = computeGoalCacheKey("Buy cheapest {item}", {
      type: "object",
      properties: { item: { type: "number" } }
    });
    expect(differentSchemaHash).not.toBe(hashA);
  });
});

describe("goal-compiler deterministic grammar", () => {
  it("compiles purchase/order cheapest available {item} into a valid achieve_facts GoalSpec", () => {
    const spec = compileGoalWithGrammar({
      goal: "Buy the cheapest available {item} under $25",
      inputValues: { item: "mug" }
    });

    expect(spec).toBeDefined();
    expect(() => goalSpecSchema.parse(spec)).not.toThrow();
    expect(spec?.kind).toBe("achieve_facts");
    expect(spec?.select).toEqual({
      targetVar: "item",
      orderBy: "price",
      direction: "asc"
    });
    expect(spec?.constraints).toEqual([
      { field: "price", operator: "lte", value: { kind: "literal", value: 25 } },
      { field: "available", operator: "eq", value: { kind: "literal", value: true } },
      { field: "item", operator: "matches_concept", value: { kind: "variable", name: "item" } }
    ]);
    expect(spec?.inputBindings).toEqual({
      item: "mug",
      currency: "USD",
      lastingIntent: true
    });
  });

  it("compiles submit form phrasing into a valid achieve_facts GoalSpec", () => {
    const spec = compileGoalWithGrammar({
      goal: "Fill and submit the dispatch form.",
      inputValues: { requester: "Jordan Vance" }
    });

    expect(spec).toBeDefined();
    expect(() => goalSpecSchema.parse(spec)).not.toThrow();
    expect(spec?.kind).toBe("achieve_facts");
    if (spec?.kind === "achieve_facts") {
      expect(spec.facts[0]?.atom.predicate).toBe("node_attr");
    }
    expect(spec?.inputBindings).toEqual({ requester: "Jordan Vance" });
  });

  it("compiles extract/list records with explicit and default fields", () => {
    const explicit = compileGoalWithGrammar({
      goal: "Extract top 5 available records with fields id, label, and status."
    });
    expect(explicit).toBeDefined();
    expect(() => goalSpecSchema.parse(explicit)).not.toThrow();
    expect(explicit?.kind).toBe("extract_data");
    if (explicit?.kind === "extract_data") {
      expect(explicit.fields).toEqual(["id", "label", "status"]);
      expect(explicit.select).toEqual({ targetVar: "item", limit: 5 });
      expect(explicit.constraints).toEqual([
        { field: "available", operator: "eq", value: { kind: "literal", value: true } }
      ]);
    }

    const fallbackFields = compileGoalWithGrammar({
      goal: "List all directory records"
    });
    expect(fallbackFields?.kind).toBe("extract_data");
    if (fallbackFields?.kind === "extract_data") {
      expect(fallbackFields.fields).toEqual(["id", "label", "status", "category"]);
    }
  });

  it("returns undefined for unrecognized free-form goals", () => {
    const unknown = compileGoalWithGrammar({
      goal: "Coordinate seasonal inventory rebalancing across regional warehouses."
    });
    expect(unknown).toBeUndefined();
  });
});

describe("createCachedGoalCompiler", () => {
  it("prioritizes native goalSpec over cache, grammar, and translator", async () => {
    const translator = vi.fn<() => GoalSpec>();
    const compiler = createCachedGoalCompiler({ translator });

    const nativeSpec: GoalSpec = {
      id: "native.custom",
      kind: "achieve_facts",
      facts: [
        {
          atom: {
            predicate: "workflow_status",
            args: [{ kind: "literal", value: "completed" }]
          }
        }
      ]
    };

    const result = await compiler.compile({
      goal: "Buy the cheapest available {item}",
      goalSpec: nativeSpec,
      inputValues: { item: "flask" }
    });

    expect(result.source).toBe("native");
    expect(result.cacheHit).toBe(false);
    expect(result.goalSpec.id).toBe("native.custom");
    expect(result.goalSpec.inputBindings).toEqual({ item: "flask" });
    expect(translator).not.toHaveBeenCalled();
    expect(compiler.cacheSize()).toBe(0);
  });

  it("uses deterministic grammar first and serves subsequent identical goals from cache without mutating bindings", async () => {
    const translator = vi.fn<() => GoalSpec>();
    const compiler = createCachedGoalCompiler({ translator });

    const first = await compiler.compile({
      goal: "Order the cheapest available {item}",
      inputValues: { item: "mug" }
    });
    expect(first.source).toBe("grammar");
    expect(first.cacheHit).toBe(false);
    expect(first.goalSpec.inputBindings).toEqual({ item: "mug", lastingIntent: true });

    const second = await compiler.compile({
      goal: "  Order   the cheapest available {item} ",
      inputValues: { item: "flask" }
    });
    expect(second.source).toBe("cache");
    expect(second.cacheHit).toBe(true);
    expect(second.goalHash).toBe(first.goalHash);
    expect(second.goalSpec.inputBindings).toEqual({ item: "flask", lastingIntent: true });
    expect(first.goalSpec.inputBindings).toEqual({ item: "mug", lastingIntent: true });
    expect(translator).not.toHaveBeenCalled();
  });

  it("invokes injected translator at most once per goalHash, validates before caching, and deduplicates concurrent calls", async () => {
    const translatedSpec: GoalSpec = {
      id: "translated.rebalance",
      kind: "achieve_facts",
      facts: [
        {
          atom: {
            predicate: "inventory_balanced",
            args: [{ kind: "literal", value: true }]
          }
        }
      ]
    };

    const translator = vi.fn(async () => {
      await Promise.resolve();
      return translatedSpec;
    });

    const compiler = createCachedGoalCompiler({ translator });
    const goal = "Coordinate regional inventory rebalancing for {region}";
    const inputs = {
      type: "object",
      properties: { region: { type: "string" } }
    } as const;

    const [concurrentA, concurrentB] = await Promise.all([
      compiler.compile({ goal, inputs, inputValues: { region: "north" } }),
      compiler.compile({ goal, inputs, inputValues: { region: "south" } })
    ]);

    expect(translator).toHaveBeenCalledTimes(1);
    expect(concurrentA.goalHash).toBe(concurrentB.goalHash);
    expect(concurrentA.goalSpec.inputBindings).toEqual({ region: "north" });
    expect(concurrentB.goalSpec.inputBindings).toEqual({ region: "south" });
    expect([concurrentA.source, concurrentB.source].sort()).toEqual(["cache", "translator"]);

    const third = await compiler.compile({
      goal: `  ${goal}  `,
      inputs,
      inputValues: { region: "west" }
    });
    expect(translator).toHaveBeenCalledTimes(1);
    expect(third.source).toBe("cache");
    expect(third.cacheHit).toBe(true);
    expect(third.goalSpec.inputBindings).toEqual({ region: "west" });
  });

  it("refuses and never caches an invalid GoalSpec returned by a translator", async () => {
    const badTranslator = vi.fn(
      () => ({ kind: "achieve_facts", facts: [] }) as unknown as GoalSpec
    );
    const compiler = createCachedGoalCompiler({ translator: badTranslator });

    await expect(
      compiler.compile({ goal: "Coordinate regional inventory rebalancing" })
    ).rejects.toThrow("goal_compiler.invalid_translator_goal_spec");

    expect(compiler.cacheSize()).toBe(0);
  });

  it("throws a clear error when goal is unrecognized and no translator is configured", async () => {
    const compiler = createCachedGoalCompiler();
    await expect(
      compiler.compile({ goal: "Coordinate regional inventory rebalancing" })
    ).rejects.toThrow("goal_compiler.no_translator_for_unrecognized_goal");
  });
});
