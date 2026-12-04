// t787 fix 1 (`run-mvskptb1-c9cef4fe`): a layer the build closed while
// exploring becomes a handler of the submitted Flow, with no model. The build's
// permission wrapper records each press the domain answered as clearing a
// layer over the page; a submission whose Flow has no step of its own for that
// press gets a handler in every part that presses it whenever its control
// shows; and a run on a page where the layer shows presses it before the
// covered step, then carries on.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { type AutomationStudioNodeDefinition } from "../../../../framework/automation-service/nodes/index.ts";
import { automationStudioFlowBootstrapActionPermissions } from "../action-permissions.ts";
import { AutomationStudioExploredInterruptions } from "../explored-interruptions.ts";

const definition: AutomationStudioNodeDefinition = {
  schemaVersion: "0.1", id: "domain.demo.press", version: "1.0.0", label: "Press", description: "Press one control", category: "action",
  source: { kind: "importer", domainId: "demo", implementationKey: "press" }, availability: { kind: "domain", domainId: "demo" }, capabilities: { executable: true },
  inputs: [{ id: "in", label: "In", valueType: "any" }], outputs: [{ id: "success", label: "Success", valueType: "any", role: "success" }, { id: "failed", label: "Failed", valueType: "any", role: "failure" }],
  parameters: [{ id: "target", label: "Target", valueType: "object", required: true }]
};
/** Each handle's control: `t10` the item the panel covers, `t20` the panel's own collapse control. */
const SELECTORS: Record<string, string> = { t10: "#item", t20: "#panel .collapse" };
const COLLAPSE = { target: { selector: SELECTORS.t20! } };

const PRESS = (handle: string, consequences: string[] = []): JsonObject => ({ node: definition.id, parameters: { target: { handle } }, consequences });

/** The domain's answer to a press of the panel's collapse control, which cleared the panel. */
function cleared(extra: JsonObject = {}): JsonObject {
  return {
    kind: "llm_evidence_tool_execution", effectApplied: true,
    evidence: { ok: true, layerCleared: { signature: { layer: { tag: "aside" }, control: { tag: "button" } }, control: "t20" } },
    draft: { actionId: definition.id, ranWith: { node: definition.id, parameters: COLLAPSE } },
    ...extra
  };
}

/** The build's record after the one exploration press that collapsed the panel. */
function explored(): AutomationStudioExploredInterruptions {
  const record = new AutomationStudioExploredInterruptions();
  record.explored({ callId: "collapse.1", toolId: "core.run_node", value: PRESS("t20") }, cleared());
  return record;
}

describe("the explored interruptions record", () => {
  it("keeps the press's node, its handles, the parameters the domain ran it with and the layer's signature", () => {
    expect(explored().list()).toEqual([{ callId: "collapse.1", node: definition.id, handles: ["t20"], parameters: COLLAPSE, signature: { layer: { tag: "aside" }, control: { tag: "button" } } }]);
  });

  it("keeps a press whole however long its signature and parameters are, past the 8,192 characters it once kept", () => {
    const record = new AutomationStudioExploredInterruptions();
    const signature = { layer: { tag: "aside", words: "w".repeat(10_000) }, control: { tag: "button" } };
    const parameters = { target: { selector: SELECTORS.t20!, path: "p".repeat(10_000) } };
    record.explored({ callId: "long", toolId: "core.run_node", value: PRESS("t20") }, cleared({ evidence: { ok: true, layerCleared: { signature, control: "t20" } }, draft: { actionId: definition.id, ranWith: { node: definition.id, parameters } } }));
    expect(record.list()).toEqual([{ callId: "long", node: definition.id, handles: ["t20"], parameters, signature }]);
  });

  it("keeps every press of the build, past the 64 it once kept", () => {
    const record = new AutomationStudioExploredInterruptions();
    for (let index = 0; index < 70; index += 1) record.explored({ callId: `collapse.${index}`, toolId: "core.run_node", value: PRESS("t20") }, cleared());
    const kept = record.list();
    expect(kept).toHaveLength(70);
    expect(kept[0]).toMatchObject({ callId: "collapse.0" });
  });

  it("keeps nothing for a press that declared a lasting act, a refused call, another tool, or an answer without a well-formed layerCleared", () => {
    const record = new AutomationStudioExploredInterruptions();
    record.explored({ toolId: "core.run_node", value: PRESS("t20", ["modify_existing"]) }, cleared());
    record.explored({ toolId: "core.run_node", value: PRESS("t20") }, cleared({ evidence: { ok: false, layerCleared: { signature: { layer: {} }, control: "t20" } } }));
    record.explored({ toolId: "demo.look", value: PRESS("t20") }, cleared());
    record.explored({ toolId: "core.run_node", value: PRESS("t20") }, cleared({ evidence: { ok: true } }));
    record.explored({ toolId: "core.run_node", value: PRESS("t20") }, cleared({ evidence: { ok: true, layerCleared: { signature: {}, control: "t20" } } }));
    record.explored({ toolId: "core.run_node", value: PRESS("t20") }, cleared({ evidence: { ok: true, layerCleared: { signature: { layer: {} }, control: "not a handle" } } }));
    record.explored({ toolId: "core.run_node", value: PRESS("t20") }, cleared({ draft: { actionId: definition.id } }));
    expect(record.list()).toEqual([]);
  });

  it("is told every call the build's permission wrapper ran, into a record it is given", async () => {
    const shared = new AutomationStudioExploredInterruptions();
    const permissions = automationStudioFlowBootstrapActionPermissions({ permittedConsequences: [], instructionIds: [], exploredInterruptions: shared, executeTool: async () => cleared() });
    await permissions.executeTool({ callId: "c9", toolId: "core.run_node", value: PRESS("t20") });
    expect(permissions.exploredInterruptions).toBe(shared);
    expect(shared.list()).toMatchObject([{ callId: "c9", node: definition.id, parameters: COLLAPSE }]);
  });
});
