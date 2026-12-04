// What a call's two views say of it, in Core's own draft-statement shape: the lines
// it changed, the choice it flipped, what stood chosen, and the item it was on.

import { describe, expect, it } from "vitest";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../../core/index.ts";
import { automationStudioLlmEvidenceParseToolExecutionResult } from "../../../../../../runtime/llm/index.ts";
import { environmentNodeStatement } from "../../statement.ts";
import { lockerEnvironment, lockerNode, lockers, lockerScreen } from "../../tests/parcel-lockers.ts";
import { environmentActedOnItem, environmentDraftFactsLeftOut } from "../index.ts";

const environment: Environment = lockerEnvironment;

function nodeOf(view: EnvironmentView, ref: string): EnvironmentNode {
  const all = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] => nodes.flatMap((node) => [node, ...all(node.children ?? [])]);
  return all(view.nodes).find((node) => node.ref === ref)!;
}

function statement(action: string, ref: string, before: EnvironmentView, after: EnvironmentView, params: JsonObject = {}) {
  const shownParams = { target: "n4f2", ...params };
  return environmentNodeStatement({
    call: { actionName: action, node: `lockers.${action}`, params: shownParams, declared: [] },
    action: environment.actions[action]!,
    shownParams,
    savedParams: {},
    consequences: [],
    views: { before, after },
    environment,
    nodes: { target: nodeOf(before, ref) },
    ...(action === "inspect" ? { data: { reads: "list:1" } } : { data: { reads: "never" } })
  });
}

describe("the lines an act changed", () => {
  it("says a count that rose, a line that reads otherwise, and lines that came and went", () => {
    const before = lockerScreen({ held: 2, extra: [lockerNode("r-hint", { kind: "note", label: "Pick a parcel" })] });
    const after = lockerScreen({ held: 3, status: "Waiting: 2 parcels", extra: [lockerNode("r-done", { kind: "note", label: "Collected" })] });
    expect(statement("press", "r-release", before, after).changed).toEqual([
      { words: '"Basket" held=3', how: "rose" },
      { words: "Waiting: 2 parcels", how: "reads" },
      { words: "Collected", how: "appeared" },
      { words: "Pick a parcel", how: "went" }
    ]);
  });

  it("is in words the call's own view shows, so Core carries them", async () => {
    const { context } = lockers();
    const before = lockerScreen({ held: 2 });
    const after = lockerScreen({ held: 3 });
    const view = context.views.present({ projectId: "p", flowId: "f" }, after).text;
    const { effect, ...rest } = statement("press", "r-release", before, after);
    const parsed = automationStudioLlmEvidenceParseToolExecutionResult({ kind: "llm_evidence_tool_execution", evidence: { view }, effectApplied: true, resultCode: "lockers.press.done", draft: { ...rest, effect, proposes: true } }, "mutate");
    expect(parsed?.draft).toMatchObject({ control: "Release", changed: [{ words: '"Basket" held=3', how: "rose" }] });
  });

  it("is never a flag, a state that did not rise, or what the act put into its own target", () => {
    const held = (value: number) => lockerScreen({ held: value });
    expect(statement("press", "r-release", held(3), held(2)).changed).toBeUndefined();
    expect(statement("press", "r-basket", held(2), held(3)).changed).toBeUndefined();
    expect(statement("press", "r-express", lockerScreen({ chosen: false }), lockerScreen({ chosen: true })).changed).toBeUndefined();
  });

  it("says nothing of an act that moved the view, of hidden or secret values, or of a line only its client renamed", () => {
    expect(statement("press", "r-release", lockerScreen(), lockerScreen({ screen: "vault", held: 9 })).changed).toBeUndefined();
    const note = (ref: string, over: Partial<EnvironmentNode>) => lockerNode(ref, { kind: "note", label: "PIN 4471" }, [], over);
    expect(statement("press", "r-release", lockerScreen(), lockerScreen({ extra: [note("r-x", { hidden: true })] })).changed).toBeUndefined();
    expect(statement("press", "r-release", lockerScreen(), lockerScreen({ extra: [note("r-y", { secret: ["label"] })] })).changed).toBeUndefined();
    expect(statement("press", "r-release", lockerScreen({ extra: [note("r-1", {})] }), lockerScreen({ extra: [note("r-2", {})] })).changed).toBeUndefined();
  });

  it("is never an undeclared attribute or one the model is not shown", () => {
    const after = lockerScreen();
    after.nodes[0] = { ...after.nodes[0]!, attributes: { ...after.nodes[0]!.attributes, code: "staff-78", extra: 4 } };
    expect(JSON.stringify(statement("press", "r-release", lockerScreen(), after))).not.toContain("staff");
  });
});

describe("a choice", () => {
  it("says the flip of the control acted on under the id the model named it by", () => {
    expect(statement("press", "r-express", lockerScreen({ chosen: false }), lockerScreen({ chosen: true })).toggle).toEqual({ key: "n4f2", to: "on" });
    expect(statement("press", "r-express", lockerScreen({ chosen: true }), lockerScreen({ chosen: false })).toggle).toEqual({ key: "n4f2", to: "off" });
    expect(statement("press", "r-express", lockerScreen({ chosen: true }), lockerScreen({ chosen: true })).toggle).toBeUndefined();
    expect(statement("press", "r-release", lockerScreen({ chosen: false }), lockerScreen({ chosen: true })).toggle).toBeUndefined();
    expect(statement("press", "r-express", lockerScreen({ chosen: false }), lockerScreen({ chosen: true, screen: "vault" })).toggle).toBeUndefined();
  });

  it("is not a state that says nothing of choosing", () => {
    const open = (value: boolean) => lockerScreen({ extra: [lockerNode("r-door", { kind: "door", label: "Door", open: value }, ["press"])] });
    expect(statement("press", "r-door", open(false), open(true)).toggle).toBeUndefined();
    expect(statement("press", "r-release", open(true), open(true)).chosen).toBeUndefined();
  });

  it("says what stood chosen as the act found it, under a code that does not change with its state", () => {
    const stood = statement("press", "r-release", lockerScreen({ chosen: true }), lockerScreen({ chosen: false })).chosen;
    expect(stood).toEqual([{ key: expect.stringMatching(/^chosen:[0-9a-f]{16}$/u), words: "Express" }]);
    expect(statement("press", "r-release", lockerScreen({ chosen: true, held: 5 }), lockerScreen()).chosen).toEqual(stood);
    expect(statement("press", "r-release", lockerScreen(), lockerScreen({ chosen: true })).chosen).toBeUndefined();
  });
});

describe("a read", () => {
  it("says the list it read and what it was on, and changed nothing", () => {
    const said = statement("inspect", "r-status", lockerScreen({ held: 1 }), lockerScreen({ held: 2, chosen: true }));
    expect(said).toMatchObject({ effect: "observe", control: "Waiting: 3 parcels", reads: "list:1" });
    expect(said).not.toHaveProperty("changed");
    expect(said).not.toHaveProperty("chosen");
    expect(statement("press", "r-release", lockerScreen(), lockerScreen())).not.toHaveProperty("reads");
  });
});

describe("the item an act was on", () => {
  it("is the row around its target, by place and by its own words", () => {
    const view = lockerScreen();
    expect(environmentActedOnItem(environment, view, nodeOf(view, "r-collect-1"), "press")).toBe("item 2/2 (Kettle)");
  });

  it("is nothing for a control in no list, and nothing where the control stands among unlike neighbours", () => {
    const view = lockerScreen();
    expect(environmentActedOnItem(environment, view, nodeOf(view, "r-release"), "press")).toBeUndefined();
    expect(environmentActedOnItem(environment, view, undefined, "go")).toBeUndefined();
  });
});

describe("what a step does not keep", () => {
  const notes = (count: number) => Array.from({ length: count }, (_each, at) => lockerNode(`r-note-${at}`, { kind: "note", label: `Parcel ${at} moved` }));
  const options = (count: number) => lockerScreen({ extra: Array.from({ length: count }, (_each, at) => lockerNode(`r-option-${at}`, { kind: "option", label: `Option ${at}`, slot: `option-${at}`, chosen: true }, ["press"])) });
  const leftOut = (before: EnvironmentView, after: EnvironmentView, effect: "observe" | "mutate" = "mutate") => environmentDraftFactsLeftOut({ environment, nodes: {}, views: { before, after }, effect });
  const REST = "Those that still stand are all in the screen above; where it collapses like lines, core.show_more shows them.";

  it("is counted, and where to see it is said", () => {
    const after = lockerScreen({ extra: notes(20) });
    expect(statement("press", "r-release", lockerScreen(), after).changed).toHaveLength(16);
    expect(leftOut(lockerScreen(), after)).toBe(`This call changed 20 lines of the screen; its step keeps 16 of them, what rose or reads otherwise first. ${REST}`);
    expect(statement("press", "r-release", options(18), options(18)).chosen).toHaveLength(16);
    expect(leftOut(options(18), options(18))).toBe(`18 stood chosen in the screen as this call found it; its step keeps the first 16. ${REST}`);
  });

  it("is nothing where the step keeps all of it, and for a read", () => {
    expect(leftOut(lockerScreen(), lockerScreen({ extra: notes(16) }))).toBeUndefined();
    expect(leftOut(options(16), options(16))).toBeUndefined();
    expect(leftOut(options(18), options(18), "observe")).toBeUndefined();
  });
});
