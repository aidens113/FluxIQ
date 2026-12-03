// @fluxiq-test-group real-sql
// What registration binds besides the six registrations, on a real FluxIQ
// instance with kiosks on Core's own gateway: the host runtime a Flow on the
// environment runs with, the sessions a run may act in, and Core's build state
// for the ids a build's model was shown.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, type ClientGatewayClientMessage } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioDomainBuildState } from "../../../../runtime/flow-authoring/domain-build-state/index.ts";
import { runWithAutomationStudioEvidenceBuildScope, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../runtime/llm/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../runtime/run-overrides/index.ts";
import { FluxIQ } from "../../../index.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { registerEnvironment } from "../index.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function instance(): Promise<FluxIQ> {
  const root = await mkdtemp(path.join(os.tmpdir(), "environment-host-runtime-"));
  const options = { rootDir: root, domainId: "kiosk", loadEnv: false, modelProvidersEnabled: false };
  const bootstrap = FluxIQ.create(options);
  try { await bootstrap.setup(); } finally { await bootstrap.close(); }
  const fluxiq = FluxIQ.create(options);
  cleanups.push(async () => {
    await fluxiq.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  registerEnvironment(fluxiq, kioskEnvironment);
  return fluxiq;
}

/** A paired kiosk that has sent its screen. */
async function connect(fluxiq: FluxIQ, clientId: string, view: EnvironmentView): Promise<string> {
  const gateway = fluxiq.programs.clientGateway;
  const { sessionId } = gateway.connect({ socket: { send: () => undefined } });
  const receive = (type: ClientGatewayClientMessage["type"], payload: JsonObject) => gateway.receive(sessionId, { id: `${clientId}.${type}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type, payload } as ClientGatewayClientMessage);
  await receive("client.hello", { clientId, clientType: "custom", capabilities: [] });
  await gateway.approvePairing(gateway.snapshot().pairings.find((item) => item.requestedBySessionId === sessionId)!.pairingCode, { approvedByUserId: "kiosk.user" });
  await receive("client.state_update", { state: { view: view as unknown as JsonObject }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } });
  return sessionId;
}

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };

describe("the host runtime registration binds", () => {
  it("is the runtime's own, and observes the screen the kiosk last sent", async () => {
    const fluxiq = await instance();
    const bundle = fluxiq.runtimeBundles.forRuntime("kiosk")!;
    await expect((async () => bundle.host!.observeRouteState!(SCOPE))()).rejects.toThrow("No Ticket kiosk client");
    await connect(fluxiq, "kiosk.a", receiptScreen());
    expect(await bundle.host!.observeRouteState!(SCOPE)).toEqual({ view: { controls: "button Done" } });
  });

  it("acts in the one kiosk a run holds, and is refused with the list when several could be meant", async () => {
    const fluxiq = await instance();
    const host = fluxiq.runtimeBundles.forRuntime("kiosk")!.host!;
    const first = await connect(fluxiq, "kiosk.a", receiptScreen());
    await runWithAutomationStudioRunOverrides({}, async () => {
      expect(await host.observeRouteState!(SCOPE)).toEqual({ view: { controls: "button Done" } });
      const second = await connect(fluxiq, "kiosk.b", paymentScreen());
      expect(await host.observeRouteState!(SCOPE)).toEqual({ view: { controls: "button Done" } });
      await expect(runWithAutomationStudioRunOverrides({}, async () => host.observeRouteState!(SCOPE))).rejects.toThrow(`(${first}, ${second})`);
    });
  });
});

describe("the ids a build's model was shown", () => {
  it("are kept in Core's build state for the environment's domain", async () => {
    const fluxiq = await instance();
    await connect(fluxiq, "kiosk.a", paymentScreen());
    const evidence = fluxiq.runtimeBundles.forRuntime("kiosk")!.evidence!;
    const build = { ...SCOPE, buildId: "build.1" };
    const opened = await runWithAutomationStudioEvidenceBuildScope(build, async () => await evidence.executeTool({ ...SCOPE, permission: async () => ({ permitted: true as const }), callId: "initial.core.show_more", toolId: "core.show_more", value: {} })) as AutomationStudioLlmEvidenceToolExecutionResult;
    expect(String((opened.evidence as JsonObject).view)).toContain("Harbour tour");
    const state = automationStudioDomainBuildState(fluxiq, "kiosk");
    await vi.waitFor(async () => expect(await state.get(build, "environment.run-views")).toBeDefined(), { timeout: 15_000 });
    expect(await state.get({ ...build, buildId: "build.2" }, "environment.run-views")).toBeUndefined();
  });
});
