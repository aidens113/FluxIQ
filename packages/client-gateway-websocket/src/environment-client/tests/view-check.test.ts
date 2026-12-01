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

  it("refuses a node that marks as secret an attribute the environment shows the model", () => {
    const view: EnvironmentView = { settled: true, nodes: [{ ref: "r-1", attributes: { role: "field", text: "Code" }, secret: ["text"] }] };
    expect(environmentClientViewIssues(kioskEnvironment, view).map((issue) => issue.code)).toEqual(["environment_client.secret_shown"]);
  });

  it("finds the problem on a child node", () => {
    const view: EnvironmentView = { settled: true, nodes: [{ ref: "r-1", attributes: { role: "group" }, children: [{ ref: "r-2", attributes: { role: "field", text: "Code" }, secret: ["text"] }] }] };
    expect(environmentClientViewIssues(kioskEnvironment, view)[0]?.path).toBe("nodes[0].children[0].secret");
  });
});
