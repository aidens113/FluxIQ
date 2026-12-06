// @fluxiq-test-group real-sql
// Starting a FluxNode whose scope restricts `sites` reads the client's newest
// view through `fluxNodeEnvironments.viewOf`: it refuses before any view is
// sent and while out of scope, and starts once an in-scope view arrives.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defineEnvironment, type Environment, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FLUXNODE_FLOW_EXPORT_FORMAT, fluxNodeSpecHash, fluxNodeSpecSchema } from "@fluxiq/contracts/fluxnode";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmProvider } from "../../../../runtime/llm/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstStepsDigest } from "../../../automation-service/service/answer-first/index.ts";
import type { FluxNodeCaller } from "../../../automation-service/service/fluxnode/index.ts";
import { FluxIQ } from "../../../index.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { registerEnvironment } from "../index.ts";

const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };

const scopedEnvironment: Environment = defineEnvironment({
  id: kioskEnvironment.id,
  title: kioskEnvironment.title,
  runtime: kioskEnvironment.runtime,
  attributes: {
    ...kioskEnvironment.attributes,
    site: { showToModel: false }
  },
  identity: kioskEnvironment.identity,
  actions: kioskEnvironment.actions,
  guidance: kioskEnvironment.guidance,
  scope: {
    allows: (view, scope) => !scope.sites?.length || view.nodes.some((node) => typeof node.attributes.site === "string" && scope.sites!.includes(node.attributes.site))
  }
});

function screenAt(site: string): EnvironmentView {
  const base = paymentScreen();
  return {
    ...base,
    nodes: [{ ...base.nodes[0]!, attributes: { ...base.nodes[0]!.attributes, site } }, ...base.nodes.slice(1)]
  };
}

describe("fluxNodeEnvironments.viewOf scope wiring", () => {
  it("refuses before a view arrives or when out of scope, and starts when the client view is in scope", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "environment-scope-view-"));
    const options = { rootDir: root, domainId: "kiosk", loadEnv: false, modelProvidersEnabled: false };
    const bootstrap = FluxIQ.create(options);
    try { await bootstrap.setup(); } finally { await bootstrap.close(); }
    const fluxiq = FluxIQ.create(options);

    try {
      registerEnvironment(fluxiq, scopedEnvironment);
      const fluxNodes = fluxiq.programs.fluxNodes;
      const spec = fluxNodeSpecSchema.parse({
        name: "kiosk.scoped-start",
        runtime: scopedEnvironment.runtime,
        goal: "Read payment tickets.",
        start: "kiosk://checkout",
        scope: { acts: [], sites: ["allowed.example"] },
        options: { judge: "off" }
      });

      const provider: AutomationStudioLlmProvider = {
        metadata: { provider: "scripted", model: "never-asked" },
        estimateCostUsd: () => 0,
        runTask: async () => { throw new Error("scope refusal or replay must not invoke the model"); }
      };
      fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));

      const dummySteps: AutomationStudioFlowDraftStep[] = [{
        position: 1,
        iteration: 1,
        callId: "call.1",
        toolId: "core.run_node",
        disposition: "kept",
        proposes: true,
        actionId: "kiosk.read",
        input: { node: "kiosk.read", parameters: {} },
        effect: "observe"
      }];
      const stepsDigest = automationStudioAnswerFirstStepsDigest(dummySteps);
      const imported = await fluxNodes.importFlow(OWNER, {
        replace: false,
        flow: {
          format: FLUXNODE_FLOW_EXPORT_FORMAT,
          formatVersion: 1,
          name: spec.name,
          specHash: await fluxNodeSpecHash(spec),
          flowId: "flow.kiosk.scoped",
          flowPath: "nodes/kiosk/scoped-start",
          flowVersion: 1,
          pinned: false,
          exportedAt: 1,
          stepsDigest,
          flow: {
            artifact: { metadata: { fluxNode: { spec } } } as unknown as JsonObject,
            saved: { steps: dummySteps, stepsDigest } as unknown as JsonObject
          }
        }
      });
      expect(imported.ok).toBe(true);

      const gateway = fluxiq.programs.clientGateway;
      const client = gateway.connect({ socket: { send: () => undefined } });
      await gateway.receive(client.sessionId, { id: "hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.hello", payload: { clientId: "kiosk.scoped.client", clientType: "custom", capabilities: [] } });
      const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === client.sessionId)!;
      await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.user" });

      // 1. Before any client state_update, latestView() is undefined and start refuses.
      expect(fluxiq.runtimeBundles.forRuntime(scopedEnvironment.runtime)?.latestView?.()).toBeUndefined();
      const beforeView = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
      expect(beforeView.ok).toBe(false);

      // 2. Out-of-scope client view: latestView() returns it, and start refuses.
      await gateway.receive(client.sessionId, { id: "view.1", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.state_update", payload: { state: { view: screenAt("denied.example") as unknown as JsonObject }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } } });
      expect(fluxiq.runtimeBundles.forRuntime(scopedEnvironment.runtime)?.latestView?.()?.nodes[0]?.attributes.site).toBe("denied.example");
      const outOfScope = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
      expect(outOfScope.ok).toBe(false);

      // 3. In-scope client view: latestView() returns it, and start passes the scope gate.
      await gateway.receive(client.sessionId, { id: "view.2", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.state_update", payload: { state: { view: screenAt("allowed.example") as unknown as JsonObject }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } } });
      expect(fluxiq.runtimeBundles.forRuntime(scopedEnvironment.runtime)?.latestView?.()?.nodes[0]?.attributes.site).toBe("allowed.example");
      const inScope = await fluxNodes.start(OWNER, { name: spec.name, inputs: {} });
      expect(inScope.ok).toBe(true);
    } finally {
      await fluxiq.close();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
