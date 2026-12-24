import { describe, expect, it } from "vitest";
import {
  CORE_PREDICATE_LIST,
  SYNTAX_GLOSSARY,
  lookupPredicateDefinition,
  translateActionSpecToEnglish,
  translateAtomToEnglish,
  translateConditionClauseToEnglish,
  translateMethodStepToEnglish,
  translateTransitionExpectationToEnglish,
  translateTruthAssertionToEnglish
} from "..";

describe("connections-inspector plain-English predicate translator & glossary", () => {
  it("translates core observation, derived-fact, and taxonomy predicates into clear English", () => {
    expect(
      translateAtomToEnglish({
        predicate: "phrase_concept",
        args: [
          { kind: "variable", name: "node", valueType: "nodeId" },
          { kind: "literal", value: "available" },
          { kind: "literal", value: "negative" }
        ]
      })
    ).toBe('Node "node" matches concept "available" with negative polarity (e.g. "Out of stock" / "Not available")');

    expect(
      translateAtomToEnglish({
        predicate: "child_of",
        args: [
          { kind: "variable", name: "node", valueType: "nodeId" },
          { kind: "variable", name: "parent", valueType: "nodeId" }
        ]
      })
    ).toBe('Node "node" is inside parent container "parent"');

    expect(
      translateAtomToEnglish({
        predicate: "parsed_currency",
        args: [
          { kind: "variable", name: "node", valueType: "nodeId" },
          { kind: "variable", name: "amount", valueType: "number" },
          { kind: "variable", name: "currency", valueType: "string" }
        ]
      })
    ).toBe('Node "node" displays price "amount" in currency "currency"');

    expect(
      translateAtomToEnglish({
        predicate: "is_a",
        args: [
          { kind: "literal", value: "mug" },
          { kind: "literal", value: "drinkware" }
        ]
      })
    ).toBe('"mug" is a subtype of "drinkware"');

    expect(
      translateAtomToEnglish({
        predicate: "offers_action",
        args: [
          { kind: "variable", name: "btn", valueType: "nodeId" },
          { kind: "literal", value: "activate" }
        ]
      })
    ).toBe('Node "btn" supports action "activate"');
  });

  it("translates 3-valued K3 truth clauses, actions, expectations, and method steps", () => {
    expect(
      translateConditionClauseToEnglish({
        atom: {
          predicate: "item_available",
          args: [{ kind: "variable", name: "parent", valueType: "nodeId" }]
        },
        expectedTruth: "false"
      })
    ).toBe('It is FALSE that: Item in container "parent" is available');

    expect(
      translateTruthAssertionToEnglish(
        {
          predicate: "control_unavailable",
          args: [{ kind: "nodeId", nodeId: "n42" }]
        },
        "unknown"
      )
    ).toBe("Truth is UNKNOWN (missing evidence) for: Control node #n42 is unavailable or disabled");

    expect(
      translateActionSpecToEnglish({
        action: "activate",
        target: { kind: "variable", name: "btn", valueType: "nodeId" }
      })
    ).toBe('Perform action "activate" on node "btn"');

    expect(
      translateTransitionExpectationToEnglish({
        kind: "context_changed",
        field: "screen",
        expectedValue: { kind: "literal", value: "cart" }
      })
    ).toBe('Expect view context field "screen" to change to "cart"');

    expect(
      translateMethodStepToEnglish({
        kind: "subgoal",
        goal: {
          predicate: "item_available",
          args: [{ kind: "variable", name: "item", valueType: "nodeId" }]
        }
      })
    ).toBe('Achieve subgoal: Item in container "item" is available');
  });

  it("provides syntax glossary entries and dictionary definitions for all core predicates", () => {
    expect(SYNTAX_GLOSSARY.some((entry) => entry.token === "?name:type")).toBe(true);
    expect(SYNTAX_GLOSSARY.some((entry) => entry.token.includes("unknown"))).toBe(true);

    const required = [
      "phrase_concept",
      "child_of",
      "parsed_currency",
      "node_attr",
      "offers_action",
      "item_available",
      "container_price",
      "container_rating",
      "control_unavailable",
      "view_state",
      "is_a",
      "has_property",
      "negates",
      "associated_with",
      "part_of",
      "contains",
      "indicates"
    ];
    for (const pred of required) {
      const def = lookupPredicateDefinition(pred);
      expect(def).toBeDefined();
      expect(def!.summary.length).toBeGreaterThan(10);
    }
    expect(CORE_PREDICATE_LIST.length).toBeGreaterThanOrEqual(required.length);
  });
});
