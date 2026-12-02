import { describe, expect, it } from "vitest";
import { AutomationStudioNodeRegistry, type AutomationStudioNodeDefinition } from "../../../../../framework/automation-service/nodes/index.ts";
import { automationStudioPlanStepConsequences } from "../../../../llm/harness-options/index.ts";
import { acceptAutomationStudioFlowBootstrapResult } from "../../authoring/index.ts";
function action(id: string): AutomationStudioNodeDefinition {
  return {
    schemaVersion: "0.1", id: `sample.${id}`, version: "1.0.0", label: id, description: id, category: "action",
    source: { kind: "importer", domainId: "sample", implementationKey: id },
    availability: { kind: "domain", domainId: "sample" }, capabilities: { executable: true },
    inputs: [{ id: "in", label: "In", valueType: "any" }],
    outputs: [{ id: "success", label: "Success", valueType: "any" }],
    parameters: [{ id: "selector", label: "Selector", valueType: "string" }, { id: "text", label: "Text", valueType: "string" }]
  };
}

describe("the Flow script format's consequence declaration", () => {
  const registry = new AutomationStudioNodeRegistry([action("type"), action("press"), action("inspect")]);
  const resolution = {
    scope: { kind: "domain" as const, domainId: "sample" },
    runtimeCapabilities: [],
    permissions: []
  };

  function press(consequences: string) {
    const flow = [
      "flow: Schedule an archive export",
      "step: name the export",
      "  node: sample.type",
      "  selector: #body",
      "  text: Nightly archive",
      "step: schedule it",
      "  node: sample.press",
      "  selector: #schedule",
      `  consequences: ${consequences}`
    ].join("\n");
    return acceptAutomationStudioFlowBootstrapResult({ result: { flow }, registry, resolution });
  }

  it("is read as the step's declaration rather than refused as a parameter no node has", () => {
    const accepted = press("send_or_publish");

    expect(accepted.ok).toBe(true);
    const node = accepted.ok ? accepted.plan.subflows[0]?.nodes[1] : undefined;
    expect(node?.definitionId).toBe("sample.press");
    expect(node?.consequences).toEqual(["send_or_publish"]);
    // It is a statement about the step, never a parameter the Flow runs with.
    expect(node?.parameters?.consequences).toBeUndefined();
    expect(node?.parameters?.selector).toBe("#schedule");
  });

  it("reads `none` as a declaration that the press causes nothing lasting, and several classes as a list", () => {
    const harmless = press("none");
    expect(harmless.ok && harmless.plan.subflows[0]?.nodes[1]?.consequences).toEqual([]);

    const both = press("create_new, send_or_publish");
    // Kept in the order written. The authoring readers bound the shape and
    // nothing more -- what a class *means*, and the order a person is asked in,
    // belong to `action-permissions/`, and `automationStudioPlanStepConsequences`
    // puts them in that order when it reads the step.
    expect(both.ok && both.plan.subflows[0]?.nodes[1]?.consequences).toEqual(["create_new", "send_or_publish"]);
    expect(automationStudioPlanStepConsequences(both.ok ? both.plan.subflows[0]?.nodes[1] : undefined).declared)
      .toEqual(["send_or_publish", "create_new"]);
  });

  it("takes a line it cannot read as a class without ever calling the key unknown, and refuses it where the classes are known", () => {
    const written = press("publish it");

    // The key exists, so the model is never told it does not. That is the whole
    // difference from `bootstrap.unknown_parameter`, which is what killed the
    // two live builds and taught the model to stop writing the line.
    const codes = written.ok ? [] : written.issues.map((issue) => issue.code);
    expect(codes).not.toContain("bootstrap.unknown_parameter");

    // The authoring readers bound the shape and pass the words on; the reader
    // that owns the vocabulary is the one that refuses them, fail-closed, so a
    // step whose declaration nobody could read never builds.
    const node = written.ok ? written.plan.subflows[0]?.nodes[1] : undefined;
    expect(node?.consequences).toEqual(["publish it"]);
    expect(automationStudioPlanStepConsequences(node).malformed).toBe(true);
    expect(automationStudioPlanStepConsequences(node).declared).toBeUndefined();
  });

  it("leaves a step that declared nothing with no declaration, which is not the same as none", () => {
    const flow = ["flow: Look", "step: read the page", "  node: sample.inspect"].join("\n");
    const accepted = acceptAutomationStudioFlowBootstrapResult({ result: { flow }, registry, resolution });

    expect(accepted.ok && accepted.plan.subflows[0]?.nodes[0]?.consequences).toBeUndefined();
  });
});
