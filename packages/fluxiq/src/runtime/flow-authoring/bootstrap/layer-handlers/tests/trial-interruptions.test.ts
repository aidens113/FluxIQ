// P6 item 3 (t799): a layer a trial pass met and the run closed becomes the
// layer handler of the next submission, as an explored close does. A help panel
// of an archive site closes by a control the client gives a durable target for.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioClearedLayer, AutomationStudioNodeAttemptTrace } from "../../../../../framework/automation-service/executor/index.ts";
import { type AutomationStudioNodeDefinition } from "../../../../../framework/automation-service/nodes/index.ts";
import { AutomationStudioExploredInterruptions } from "../../explored-interruptions.ts";

const definition: AutomationStudioNodeDefinition = {
  schemaVersion: "0.1", id: "domain.archive.press", version: "1.0.0", label: "Press", description: "Press one control", category: "action",
  source: { kind: "importer", domainId: "archive", implementationKey: "press" }, availability: { kind: "domain", domainId: "archive" }, capabilities: { executable: true },
  inputs: [{ id: "in", label: "In", valueType: "any" }], outputs: [{ id: "success", label: "Success", valueType: "any", role: "success" }, { id: "failed", label: "Failed", valueType: "any", role: "failure" }],
  parameters: [{ id: "selector", label: "Selector", valueType: "string", required: true }]
};
const CLOSE: JsonObject = { selector: "#help .close" };

const PANEL: AutomationStudioClearedLayer = { kind: "other", control: "Close", name: "Archive help panel", wayOutDefinitionId: definition.id, controlRef: CLOSE };

function attempt(layers: AutomationStudioClearedLayer[], extra: Record<string, unknown> = {}): AutomationStudioNodeAttemptTrace {
  return { nodeId: "open", status: "succeeded", clearedLayers: layers, ...extra } as unknown as AutomationStudioNodeAttemptTrace;
}

describe("recording a trial's cleared layers", () => {
  it("keeps a layer with a name, a way-out definition and a control target, once by id ?? name", () => {
    const record = new AutomationStudioExploredInterruptions();
    record.trial([attempt([PANEL]), attempt([PANEL]), attempt([{ ...PANEL, id: "help-1" }]), attempt([{ ...PANEL, id: "help-1", name: "Renamed" }])]);
    expect(record.list().map((entry) => entry.kind === "trial_close" ? entry.id ?? entry.name : "press")).toEqual(["Archive help panel", "help-1"]);
  });

  it("ignores a layer missing its name, definition or target without refusing", () => {
    const record = new AutomationStudioExploredInterruptions();
    const { name: _name, ...unnamed } = PANEL;
    const { controlRef: _target, ...untargeted } = PANEL;
    const { wayOutDefinitionId: _definition, controlRef: _ref, ...unpressed } = PANEL;
    record.trial([attempt([unnamed, untargeted, unpressed]), attempt([PANEL], { skipped: true })]);
    expect(record.list()).toEqual([]);
  });

  it("is one record for a project build's environment", () => {
    const environment = {};
    expect(AutomationStudioExploredInterruptions.of(environment)).toBe(AutomationStudioExploredInterruptions.of(environment));
  });
});
