// @fluxiq-test-group real-sql
// WE-1: a client controls recordings on its own session only, and hears when one it stopped is finished, so it may name
// it as a run's evidence at once.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../../../client-gateway/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { AutomationStudioClientGatewayBridge } from "../bridge.ts";

let tempRoot = "";
const services: AutomationStudioService[] = [];

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "client-recording-control-test-"));
});

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  await rm(tempRoot, { recursive: true, force: true });
});

let counter = 0;
function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): ClientGatewayClientMessage {
  counter += 1;
  return { id: `message.${counter}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: counter, payload } as ClientGatewayClientMessage;
}

async function lane(stopDrainMs = 0) {
  const gateway = new ClientGatewayService();
  const automationStudio = new AutomationStudioService({ dataDir: tempRoot, seedFixture: false });
  services.push(automationStudio);
  const project = await automationStudio.createProject({ name: "Recordings" });
  new AutomationStudioClientGatewayBridge({ gateway, automationStudio, stopDrainMs, clientRecordingContextProvider: () => ({ ok: true, projectId: project.id }) });
  const client = async (clientId: string) => {
    const session = gateway.connect();
    await gateway.receive(session.sessionId, message("client.hello", { clientId, clientType: "custom", name: clientId }));
    const pairing = gateway.snapshot().pairings.find((each) => each.requestedBySessionId === session.sessionId && !each.consumedAt)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.test" });
    return session.sessionId;
  };
  const said = (sessionId: string, type: string) => gateway.outbound(sessionId).filter((sent) => sent.type === type).map((sent) => sent.payload as Record<string, unknown>);
  return { gateway, automationStudio, project, client, said };
}

describe("a client's own recording", () => {
  it("is told once its Stop has finished the recording, and the recording names the client that made it", async () => {
    const { gateway, automationStudio, project, client, said } = await lane();
    const phone = await client("phone.1");
    await gateway.receive(phone, message("client.start_recording", { recordingId: "recording.own", description: "How a message is sent." }));
    expect(said(phone, "server.start_recording")).toEqual([expect.objectContaining({ recordingId: "recording.own", projectId: project.id })]);
    await gateway.receive(phone, message("client.stop_recording", { recordingId: "recording.own" }));
    const stored = await automationStudio.getRecordingSession("recording.own", project.id);
    expect(stored.endedAt).toBeDefined();
    expect(stored.metadata.clientRecordingOwner).toMatch(/^trusted:/u);
    expect(said(phone, "server.stop_recording")).toEqual([{ recordingId: "recording.own" }]);
  });

  it("answers a Start or a Stop asked again the same way, making and finishing nothing twice", async () => {
    const { gateway, automationStudio, client, said } = await lane();
    const create = vi.spyOn(automationStudio, "createRecording");
    const phone = await client("phone.2");
    await gateway.receive(phone, message("client.start_recording", { recordingId: "recording.again", description: "How a message is sent." }));
    await gateway.receive(phone, message("client.start_recording", { recordingId: "recording.again", description: "How a message is sent." }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(said(phone, "server.start_recording").map((each) => each.recordingId)).toEqual(["recording.again", "recording.again"]);
    await gateway.receive(phone, message("client.stop_recording", { recordingId: "recording.again" }));
    await gateway.receive(phone, message("client.stop_recording", { recordingId: "recording.again" }));
    expect(said(phone, "server.stop_recording")).toEqual([{ recordingId: "recording.again" }, { recordingId: "recording.again" }]);
    expect(said(phone, "server.error")).toEqual([]);
  });

  it("cannot be stopped by another client, which is told in words that name the recording and not whose it is", async () => {
    const { gateway, automationStudio, project, client, said } = await lane();
    const phone = await client("phone.3");
    const other = await client("other.3");
    await gateway.receive(phone, message("client.start_recording", { recordingId: "recording.mine", description: "How a message is sent." }));
    await gateway.receive(other, message("client.stop_recording", { recordingId: "recording.mine" }));
    await gateway.receive(other, message("client.stop_recording", { recordingId: "recording.nobodys" }));
    expect((await automationStudio.getRecordingSession("recording.mine", project.id)).endedAt).toBeUndefined();
    const refusals = said(other, "server.error");
    expect(refusals).toEqual([
      { code: "recording.not_open_here", message: "This client has no recording recording.mine to stop.", metadata: { recordingId: "recording.mine" } },
      { code: "recording.not_open_here", message: "This client has no recording recording.nobodys to stop.", metadata: { recordingId: "recording.nobodys" } }
    ]);
    expect(said(other, "server.stop_recording")).toEqual([]);
    expect(said(phone, "server.stop_recording")).toEqual([]);
  });

  it("names the recording in each refusal of its start", async () => {
    const gateway = new ClientGatewayService();
    const automationStudio = new AutomationStudioService({ dataDir: tempRoot, seedFixture: false });
    services.push(automationStudio);
    new AutomationStudioClientGatewayBridge({ gateway, automationStudio, stopDrainMs: 0 });
    const session = gateway.connect();
    await gateway.receive(session.sessionId, message("client.hello", { clientId: "phone.4", clientType: "custom", name: "phone.4" }));
    await gateway.approvePairing(gateway.snapshot().pairings[0]!.pairingCode, { approvedByUserId: "user.test" });
    await gateway.receive(session.sessionId, message("client.start_recording", { recordingId: "recording.undescribed" }));
    await gateway.receive(session.sessionId, message("client.start_recording", { recordingId: "recording.homeless", description: "How a message is sent." }));
    const refusals = gateway.outbound(session.sessionId).filter((sent) => sent.type === "server.error").map((sent) => sent.payload as { code?: string; metadata?: Record<string, unknown> });
    expect(refusals.map((each) => [each.code, each.metadata?.recordingId])).toEqual([["recording.description_required", "recording.undescribed"], ["recording.project_required", "recording.homeless"]]);
  });

  it("is not said to be finished when a newer recording of the client opened while it was finishing", async () => {
    const { gateway, automationStudio, project, client, said } = await lane(30);
    const phone = await client("phone.5");
    await gateway.receive(phone, message("client.start_recording", { recordingId: "recording.first", description: "How a message is sent." }));
    const stopping = gateway.receive(phone, message("client.stop_recording", { recordingId: "recording.first" }));
    await gateway.receive(phone, message("client.start_recording", { recordingId: "recording.second", description: "How a message is sent again." }));
    await stopping;
    expect((await automationStudio.getRecordingSession("recording.first", project.id)).endedAt).toBeDefined();
    expect(said(phone, "server.start_recording").map((each) => each.recordingId)).toEqual(["recording.first", "recording.second"]);
    expect(said(phone, "server.stop_recording")).toEqual([]);
  });
});
