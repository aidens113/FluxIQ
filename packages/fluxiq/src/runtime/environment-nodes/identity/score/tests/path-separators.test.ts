import { describe, expect, it } from "vitest";
import { environmentNodeIdentityRecord } from "../../record/index.ts";
import type { EnvironmentNodeRules } from "../../rules/index.ts";
import { matchEnvironmentNode } from "../../match/index.ts";
import { scoreEnvironmentNode } from "../index.ts";

const rulesWith = (separators?: string): EnvironmentNodeRules => ({
  environmentId: "paths",
  attributes: { route: { weight: 10, compare: "path", ...(separators === undefined ? {} : { separators }) } },
  identity: { idFrom: ["route"] }
});
const node = (ref: string, route: string) => ({ ref, attributes: { route } });
const SAVED = "main > ul > li:nth-child(2) > button";
const MOVED = "main > ul > li:nth-child(3) > button";

describe("the separators an attribute declares for its path", () => {
  it("default to whitespace, slash and dot", () => {
    const score = scoreEnvironmentNode(rulesWith(), environmentNodeIdentityRecord(rulesWith(), node("a", SAVED)), node("b", MOVED));
    expect(score.contributions[0]?.similarity).toBeCloseTo(4 / 6, 10);
  });

  it("split a path at the declared characters instead, whitespace always included", () => {
    const rules = rulesWith(">():");
    const score = scoreEnvironmentNode(rules, environmentNodeIdentityRecord(rules, node("a", SAVED)), node("b", MOVED));
    expect(score.contributions[0]?.similarity).toBeCloseTo(5 / 7, 10);
    const split = rulesWith(">():-");
    expect(scoreEnvironmentNode(split, environmentNodeIdentityRecord(split, node("a", SAVED)), node("b", MOVED)).contributions[0]?.similarity).toBeCloseTo(6 / 8, 10);
  });

  it("are used on the candidate side too, in a match as in a score", () => {
    const rules = rulesWith(">():-");
    const saved = environmentNodeIdentityRecord(rules, node("a", SAVED));
    const near = node("near", MOVED);
    const far = node("far", "footer > nav > a:first-child > span");
    expect(matchEnvironmentNode(rules, saved, [far, near])).toMatchObject({ status: "matched", node: near });
    expect(scoreEnvironmentNode(rules, saved, near).normalizedScore).toBeCloseTo(6 / 8, 3);
  });
});
