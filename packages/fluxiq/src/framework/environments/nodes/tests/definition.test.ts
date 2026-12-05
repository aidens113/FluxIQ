import { defineEnvironment, environmentNodeId } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import { describe, expect, it } from "vitest";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { buildAutomationStudioFlowBootstrapContext } from "../../../../runtime/flow-authoring/bootstrap/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { environmentNodeDefinition, environmentNodeRuntime } from "../index.ts";

const names = environmentNames(kioskEnvironment);

describe("environment node descriptions", () => {
  it("surface lasting classes and their consequences, and mark non-lasting actions with consequences: []", () => {
    expect(environmentNodeDefinition(names, "tap", kioskEnvironment.actions.tap!).description)
      .toBe("Tap a control on the screen. Non-lasting (consequences: []).");
    expect(environmentNodeDefinition(names, "read", kioskEnvironment.actions.read!).description)
      .toBe("Read the tickets listed on the screen. Non-lasting (consequences: []).");
    expect(environmentNodeDefinition(names, "pay", kioskEnvironment.actions.pay!).description)
      .toBe('Pay the amount shown with the card on file. Lasting (money; consequences: ["move_money"]).');
  });

  it("surface every lasting act class and per-call declared consequences cleanly", () => {
    const environment = defineEnvironment({
      id: "desk",
      title: "Order desk",
      runtime: "desk",
      attributes: { name: { weight: 10 } },
      identity: { idFrom: ["name"] },
      actions: {
        receipt: { description: "Print a till receipt", params: z.object({ target: environmentNodeId() }) },
        mark: { description: "Update an order.", params: z.object({ target: environmentNodeId() }), lasting: "change" },
        discard: { description: "Throw away a slip.", params: z.object({ target: environmentNodeId() }), lasting: "delete" },
        notify: { description: "Send an update.", params: z.object({ target: environmentNodeId() }), lasting: "send" },
        press: { description: "Press a control.", params: z.object({ target: environmentNodeId() }), consequences: "declared" },
        enter: { description: "Type text.", params: z.object({ target: environmentNodeId(), submit: z.boolean().optional() }), consequences: { declaredWhen: "submit" } }
      },
      guidance: { instructions: "Use actions on items." }
    });
    const deskNames = environmentNames(environment);
    expect(environmentNodeDefinition(deskNames, "receipt", environment.actions.receipt!).description)
      .toBe("Print a till receipt. Non-lasting (consequences: []).");
    expect(environmentNodeDefinition(deskNames, "mark", environment.actions.mark!).description)
      .toBe('Update an order. Lasting (change; consequences: ["modify_existing", "create_new"]).');
    expect(environmentNodeDefinition(deskNames, "discard", environment.actions.discard!).description)
      .toBe('Throw away a slip. Lasting (delete; consequences: ["delete"]).');
    expect(environmentNodeDefinition(deskNames, "notify", environment.actions.notify!).description)
      .toBe('Send an update. Lasting (send; consequences: ["send_or_publish"]).');
    expect(environmentNodeDefinition(deskNames, "press", environment.actions.press!).description)
      .toBe("Press a control. Consequences vary by target (declare consequences, or [] when non-lasting).");
    expect(environmentNodeDefinition(deskNames, "enter", environment.actions.enter!).description)
      .toBe("Type text. Consequences vary when submit is true (declare consequences, or [] when non-lasting).");

    const runtime = environmentNodeRuntime(environment, environmentNodeRules(environment), deskNames);
    const catalog = buildAutomationStudioFlowBootstrapContext({
      registry: { list: () => runtime.listDefinitions() } as unknown as NonNullable<Parameters<typeof buildAutomationStudioFlowBootstrapContext>[0]["registry"]>,
      resolution: {
        scope: { kind: "domain", domainId: "desk" },
        runtimeCapabilities: [deskNames.capability],
        permissions: []
      }
    }).nodeCatalog;
    expect(catalog.find((entry) => entry.id === "desk.receipt")?.description).toContain("Non-lasting (consequences: [])");
    expect(catalog.find((entry) => entry.id === "desk.mark")?.description).toContain('Lasting (change; consequences: ["modify_existing", "create_new"])');
  });
});
