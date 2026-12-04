// @fluxiq-test-group real-sql
// A recording keeps a state however deep it nests, and a write nothing waits for that fails is told, never left to end the process.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "@fluxiq/contracts/core";
import { jsonText } from "@fluxiq/contracts/json";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../../../client-gateway/index.ts";
import { defineInput, IoRegistry } from "../../../../io/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { deepEnvironmentView } from "../../../environment-nodes/tests/deep-view.ts";
import { AutomationStudioClientGatewayBridge } from "../bridge.ts";

const SLOW = 60_000;
let root = "";
let service: AutomationStudioService;
const unhandled: unknown[] = [];
const hear = (error: unknown): void => { unhandled.push(error); };

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-deep-state-"));
  service = new AutomationStudioService({ seedFixture: false, dataDir: root });
  unhandled.length = 0;
  process.on("unhandledRejection", hear);
});

afterEach(async () => {
  process.off("unhandledRejection", hear);
  await service.close();
  await rm(root, { recursive: true, force: true });
});

async function recording() {
  const gateway = new ClientGatewayService({});
  const io = new IoRegistry();
  io.register({ domainId: "kiosk", inputs: [defineInput({ definition: { id: "kiosk.view", title: "Screen", role: "state" }, mode: "stream" })], outputs: [] });
  const bridge = new AutomationStudioClientGatewayBridge({ gateway, automationStudio: service, io, stopDrainMs: 0 });
  const { sessionId } = gateway.connect();
  await gateway.receive(sessionId, message("client.hello", { clientId: "client.kiosk", clientType: "custom", name: "Kiosk", metadata: { domainId: "kiosk" } }));
  await gateway.approvePairing(gateway.snapshot().pairings[0]?.pairingCode ?? "", { approvedByUserId: "user.test" });
  const project = await service.createProject({ name: "Kiosk" });
  const started = await bridge.startRecording({ projectId: project.id, description: "Shows the steps the automation repeats.", sessionId, domainId: "kiosk" });
  return { gateway, bridge, sessionId, stored: async () => await service.getRecordingSession(started.recordingId, project.id) };
}

describe.each([1_000, 10_000])("a state %i levels deep", (levels) => {
  it.each([["on the state input", { domainId: "kiosk", inputId: "kiosk.view" }], ["beside every input", {}]])("is recorded whole, %s, and the recording stops and is read back", async (_where, metadata) => {
    const { bridge, gateway, sessionId, stored } = await recording();
    const view = deepEnvironmentView(levels, (level) => ({ ref: `r-${level}`, attributes: { role: "row", text: `Row ${level}` } }));
    await gateway.receive(sessionId, message("client.state_update", { state: { view: view as unknown as JsonObject }, metadata }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await bridge.stopRecording(sessionId)).not.toBeNull();
    const { timeline } = await stored();
    expect(timeline).toHaveLength(1);
    expect(jsonText(timeline[0])).toContain(`Row ${levels - 1}`);
    expect(unhandled).toEqual([]);
  }, SLOW);
});

it("a queued write that fails is told on the gateway's audit and nothing is left unhandled", async () => {
  const { gateway, sessionId } = await recording();
  vi.spyOn(service, "appendRecordingEvents").mockRejectedValueOnce(new RangeError("Maximum call stack size exceeded"));
  await gateway.receive(sessionId, message("client.state_update", { state: { ready: true } }));
  await vi.waitFor(() => expect(gateway.snapshot().auditLog.map((entry) => entry.type)).toContain("recording.entries_not_written"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(unhandled).toEqual([]);
  expect(gateway.snapshot().sessions[0]?.status).toBe("ready");
}, SLOW);

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `${type}.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
