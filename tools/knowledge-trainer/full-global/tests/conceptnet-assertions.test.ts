import { describe, expect, it } from "vitest";
import { CONCEPTNET_LICENSE, parseConceptNetAssertionLines } from "../conceptnet-assertions.ts";

describe("ConceptNet offline training input", () => {
  it("normalizes requested English relations and retains source attribution", async () => {
    const rows = [
      "/a/1\t/r/HasPrerequisite\t/c/en/checkout\t/c/en/cart_has_items\t{\"weight\":2}",
      "/a/2\t/r/Causes\t/c/en/delete/v\t/c/en/item_removed\t{\"weight\":1}",
      "/a/3\t/r/UsedFor\t/c/es/compra\t/c/en/buy\t{\"weight\":1}",
      "/a/4\t/r/NotRelatedTo\t/c/en/cart\t/c/en/checkout\t{\"weight\":1}"
    ];
    const result = await parseConceptNetAssertionLines(rows);
    expect(result.facts.map((fact) => fact.predicate)).toEqual(["has_prerequisite", "causes"]);
    expect(result.facts[0]?.args.map((term) => term.kind === "literal" ? term.value : "")).toEqual(["checkout", "cart_has_items"]);
    expect(result.facts[0]?.license).toBe(CONCEPTNET_LICENSE);
    expect(result.facts[1]?.args[0]).toMatchObject({ value: "delete" });
    expect(result.stats.filteredAssertions).toBe(0);
  });
});
