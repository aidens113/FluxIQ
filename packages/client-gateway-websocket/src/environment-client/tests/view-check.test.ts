import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { kioskEnvironment, ticketsScreen, undeclaredActionScreen } from "../../tests/environment-fixture.ts";
import { environmentClientViewIssues } from "../index.ts";

describe("environmentClientViewIssues", () => {
  it("passes a view that fits the definition, checked as it will be sent: secret values dropped", () => {
    expect(environmentClientViewIssues(kioskEnvironment, ticketsScreen)).toEqual([]);
  });

  it("names an action the environment does not declare", () => {
    expect(environmentClientViewIssues(kioskEnvironment, undeclaredActionScreen).map((issue) => issue.code)).toEqual(["environment.undeclared_node_action"]);
  });

  it("passes a node that marks secret an attribute the environment shows the model: a node marks its own secrets, and the value is dropped before the check", () => {
    const view: EnvironmentView = { settled: true, nodes: [{ ref: "r-1", attributes: { role: "group" }, children: [{ ref: "r-2", attributes: { role: "field", text: "tidewater" }, secret: ["text"] }] }] };
    expect(environmentClientViewIssues(kioskEnvironment, view)).toEqual([]);
  });

  it("drops secret values even when an attribute omits showToModel and defaults to shown", () => {
    const envWithShownDefault = { ...kioskEnvironment, attributes: { ...kioskEnvironment.attributes, code: { weight: 4 } } };
    const view: EnvironmentView = { settled: true, nodes: [{ ref: "r-1", attributes: { role: "field", code: "secret-123" }, secret: ["code"] }] };
    expect(environmentClientViewIssues(envWithShownDefault, view)).toEqual([]);
    expect(environmentClientViewIssues(envWithShownDefault, { settled: true, nodes: [{ ref: "r-1", attributes: { role: "field", code: "secret-123" }, secret: "code" as unknown as string[] }] }).map((i) => i.code)).toEqual(["environment.secret_not_a_list"]);
  });

  it("finds the problem on a child node", () => {
    const view: EnvironmentView = { settled: true, nodes: [{ ref: "r-1", attributes: { role: "group" }, children: [{ ref: "r-2", attributes: { role: "field", text: "Code" }, actions: ["fly"] }] }] };
    expect(environmentClientViewIssues(kioskEnvironment, view)[0]?.path).toBe("nodes[0].children[0].actions");
  });
});
