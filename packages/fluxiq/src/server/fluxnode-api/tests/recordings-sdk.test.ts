// @fluxiq-test-group real-sql
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FluxIQ } from "@fluxiq/sdk";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../../client-gateway/index.ts";
import { AutomationStudioService } from "../../../framework/automation-service/service.ts";
import { createFluxNodeService } from "../../../framework/automation-service/service/fluxnode/index.ts";
import { AutomationStudioClientGatewayBridge } from "../../../runtime/recording/client-gateway/index.ts";
import { fluxNodeApiHandler } from "../api-handler.ts";

const cleanups: (() => Promise<void>)[] = [];
let seq = 0;

function clientMessage<TType extends ClientGatewayClientMessage["type"]>(
  type: TType,
  payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]
): ClientGatewayClientMessage {
  seq += 1;
  return { id: `msg.${seq}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: seq, payload } as ClientGatewayClientMessage;
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("@fluxiq/sdk over real FluxNode HTTP API", () => {
  it("runs the full recording lifecycle from startRecording through deleteRecordings", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "fluxnode-sdk-rec-"));
    const sdkHome = await mkdtemp(path.join(os.tmpdir(), "fluxnode-sdk-home-"));
    const service = new AutomationStudioService({ dataDir: tempDir, seedFixture: false });
    const gateway = new ClientGatewayService();
    const bridge = new AutomationStudioClientGatewayBridge({ gateway, automationStudio: service, stopDrainMs: 0 });
    const fluxNodes = createFluxNodeService({
      service,
      domainId: "kiosk",
      projectAccess: async () => true,
      clientGateway: gateway,
      clientGatewayBridge: bridge
    });
    const server = createServer(fluxNodeApiHandler(fluxNodes));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    cleanups.unshift(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
      await fluxNodes.close?.();
      await gateway.close();
      await service.close();
      await rm(tempDir, { recursive: true, force: true });
      await rm(sdkHome, { recursive: true, force: true });
    });

    const project = await service.createProject({ name: "SDK Recordings", domainId: "kiosk" });
    const connected = gateway.connect();
    await gateway.receive(connected.sessionId, clientMessage("client.hello", {
      clientId: "client.sdk.1",
      clientType: "custom",
      name: "SDK Client",
      metadata: { domainId: "kiosk" }
    }));
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === connected.sessionId && !item.consumedAt)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.owner" });

    const fluxiq = await FluxIQ.connect({
      url: `http://127.0.0.1:${port}`,
      env: { FLUXIQ_CONFIG_DIR: sdkHome },
      cwd: sdkHome
    });

    const started = await fluxiq.startRecording({
      description: "Checkout walkthrough",
      home: project.id,
      clientId: "client.sdk.1",
      domainId: "kiosk"
    });
    expect(started).toMatchObject({
      projectId: project.id,
      description: "Checkout walkthrough",
      status: "recording",
      clientId: "client.sdk.1"
    });

    const describedWhileActive = await fluxiq.describeRecording(started.recordingId, {
      name: "Checkout Flow",
      description: "Updated checkout walkthrough",
      archived: false,
      home: project.id
    });
    expect(describedWhileActive).toMatchObject({
      recordingId: started.recordingId,
      name: "Checkout Flow",
      description: "Updated checkout walkthrough",
      archived: false
    });

    const stopped = await fluxiq.stopRecording({ recordingId: started.recordingId, home: project.id });
    expect(stopped).toMatchObject({
      recordingId: started.recordingId,
      status: "completed"
    });

    const listed = await fluxiq.listRecordings({ home: project.id, limit: 10, offset: 0 });
    expect(listed.total).toBe(1);
    expect(listed.recordings.map((item) => item.recordingId)).toEqual([started.recordingId]);

    const deleted = await fluxiq.deleteRecordings({ recordingIds: [started.recordingId], home: project.id });
    expect(deleted).toEqual({
      deletedRecordingIds: [started.recordingId],
      deletedProposalIds: []
    });

    const afterDelete = await fluxiq.listRecordings({ home: project.id });
    expect(afterDelete.total).toBe(0);
    expect(afterDelete.recordings).toEqual([]);
  });
});
