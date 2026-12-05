// @fluxiq-test-group real-sql
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  type ClientGatewayClientMessage,
  type ClientGatewayServerMessage,
  ClientGatewayService
} from "../../../../client-gateway/index.ts";
import { AutomationStudioService } from "../../../../framework/automation-service/service.ts";
import { AutomationStudioClientGatewayBridge } from "../bridge.ts";
import { ownerProjectRecordingContext } from "../owner-project-context.ts";

const tempDirs: string[] = [];
const services: AutomationStudioService[] = [];
let messageSequence = 0;

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "fluxiq-recording-access-"));
  tempDirs.push(dir);
  return dir;
}

function createService(): AutomationStudioService {
  const service = new AutomationStudioService({ dataDir: createTempDir(), seedFixture: false });
  services.push(service);
  return service;
}

function nextMessageId(): string {
  messageSequence += 1;
  return `msg.${messageSequence}`;
}

async function pairClient(
  gateway: ClientGatewayService,
  options: { clientId: string; name: string; approvedByUserId: string }
) {
  const connected = gateway.connect();
  await gateway.receive(connected.sessionId, {
    id: nextMessageId(),
    type: "client.hello",
    protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
    timestamp: Date.now(),
    payload: { clientId: options.clientId, clientType: "custom", name: options.name }
  });
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === connected.sessionId);
  expect(pairing).toBeDefined();
  const approved = await gateway.approvePairing(pairing!.pairingCode, { approvedByUserId: options.approvedByUserId });
  expect(approved).not.toBeNull();
  return {
    sessionId: connected.sessionId,
    send: async <TType extends ClientGatewayClientMessage["type"]>(
      type: TType,
      payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]
    ): Promise<void> => {
      await gateway.receive(connected.sessionId, {
        id: nextMessageId(),
        type,
        protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
        timestamp: Date.now(),
        payload
      } as Extract<ClientGatewayClientMessage, { type: TType }>);
    },
    outbound: (): ClientGatewayServerMessage[] => gateway.outbound(connected.sessionId)
  };
}

afterEach(async () => {
  while (services.length > 0) {
    const service = services.pop();
    if (service) await service.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("AutomationStudioClientGatewayBridge project access enforcement", () => {
  it("refuses client.start_recording naming an arbitrary projectId when no context provider is wired (fail closed)", async () => {
    const automationStudio = createService();
    const project = await automationStudio.createProject({ name: "Target project", domainId: "kiosk" });
    const gateway = new ClientGatewayService();
    new AutomationStudioClientGatewayBridge({ gateway, automationStudio, stopDrainMs: 0 });
    const client = await pairClient(gateway, { clientId: "phone.noprovider", name: "Phone", approvedByUserId: "user.alice" });

    await client.send("client.start_recording", { recordingId: "rec.noprovider.named", projectId: project.id, description: "Unauthorized named start" });
    await client.send("client.start_recording", { recordingId: "rec.noprovider.omitted", description: "Omitted project start" });

    const errors = client.outbound().filter((item) => item.type === "server.error");
    const starts = client.outbound().filter((item) => item.type === "server.start_recording");
    expect(starts).toHaveLength(0);
    expect(errors.map((item) => item.payload)).toEqual([
      expect.objectContaining({ code: "recording.project_required", metadata: expect.objectContaining({ recordingId: "rec.noprovider.named" }) }),
      expect.objectContaining({ code: "recording.project_required", metadata: expect.objectContaining({ recordingId: "rec.noprovider.omitted" }) })
    ]);
    expect(await automationStudio.listRecordingSessionSummaries(project.id)).toHaveLength(0);
  });

  it("enforces ownerProjectRecordingContext fail closed when naming a project outside the recording home", async () => {
    const automationStudio = createService();
    const homeProject = await automationStudio.createProject({ name: "FluxNodes", domainId: "kiosk" });
    const otherProject = await automationStudio.createProject({ name: "Private project", domainId: "kiosk" });
    const gateway = new ClientGatewayService();
    new AutomationStudioClientGatewayBridge({
      gateway,
      automationStudio,
      stopDrainMs: 0,
      clientRecordingContextProvider: ownerProjectRecordingContext(async () => homeProject.id)
    });
    const client = await pairClient(gateway, { clientId: "phone.local", name: "Local Phone", approvedByUserId: "owner.local" });

    await client.send("client.start_recording", { recordingId: "rec.local.foreign", projectId: otherProject.id, description: "Foreign project" });
    await client.send("client.start_recording", { recordingId: "rec.local.home", projectId: homeProject.id, description: "Explicit home project" });
    await client.send("client.stop_recording", { recordingId: "rec.local.home" });
    await client.send("client.start_recording", { recordingId: "rec.local.omitted", description: "Omitted uses home" });
    await client.send("client.stop_recording", { recordingId: "rec.local.omitted" });

    const errors = client.outbound().filter((item) => item.type === "server.error");
    const starts = client.outbound().filter((item) => item.type === "server.start_recording");
    expect(errors).toHaveLength(1);
    expect(errors[0]?.payload).toMatchObject({
      code: "recording.project_context_mismatch",
      metadata: expect.objectContaining({ recordingId: "rec.local.foreign" })
    });
    expect(errors[0]?.payload.message).not.toContain(homeProject.id);
    expect(starts.map((item) => item.payload)).toEqual([
      expect.objectContaining({ recordingId: "rec.local.home", projectId: homeProject.id }),
      expect.objectContaining({ recordingId: "rec.local.omitted", projectId: homeProject.id })
    ]);
    expect(await automationStudio.listRecordingSessionSummaries(otherProject.id)).toHaveLength(0);
    expect((await automationStudio.listRecordingSessionSummaries(homeProject.id)).map((item) => item.recordingId).sort()).toEqual(["rec.local.home", "rec.local.omitted"]);
  });

  it("enforces panel/multi-user context provider checks for both denied and lax providers, allows authorized projects, and preserves stop ownership", async () => {
    const automationStudio = createService();
    const aliceProject = await automationStudio.createProject({ name: "Alice Project", domainId: "kiosk" });
    const bobProject = await automationStudio.createProject({ name: "Bob Project", domainId: "kiosk" });
    const homeByUser = new Map<string, string>([
      ["user.alice", aliceProject.id],
      ["user.bob", bobProject.id]
    ]);
    const provider = vi.fn(({ session, request }: { session: { operatorUserId?: string }; request: { projectId?: string | null } }) => {
      const authorized = session.operatorUserId ? homeByUser.get(session.operatorUserId) : undefined;
      if (!authorized) {
        return { ok: false as const, code: "recording.project_required", message: "No authorized project." };
      }
      if (request.projectId !== undefined && request.projectId !== null && request.projectId !== authorized) {
        return { ok: false as const, code: "recording.project_context_mismatch", message: "Project access denied for this client." };
      }
      return { ok: true as const, projectId: authorized };
    });

    const gateway = new ClientGatewayService();
    const bridge = new AutomationStudioClientGatewayBridge({
      gateway,
      automationStudio,
      stopDrainMs: 0,
      clientRecordingContextProvider: provider
    });
    const alice = await pairClient(gateway, { clientId: "phone.alice", name: "Alice Phone", approvedByUserId: "user.alice" });
    const bob = await pairClient(gateway, { clientId: "phone.bob", name: "Bob Phone", approvedByUserId: "user.bob" });

    // (a) Alice names Bob's project -> denied by context provider.
    await alice.send("client.start_recording", { recordingId: "rec.cross-tenant", projectId: bobProject.id, description: "Cross tenant attempt" });
    // Blank projectId -> denied fail-closed (never coerced to authorized project).
    await alice.send("client.start_recording", { recordingId: "rec.blank-project", projectId: "", description: "Blank project bypass attempt" });
    // (c) Alice names her own authorized project -> provider is still called and allows it.
    await alice.send("client.start_recording", { recordingId: "rec.alice.named", projectId: aliceProject.id, description: "Alice authorized named start" });
    // Retry with mismatched projectId -> refused.
    await alice.send("client.start_recording", { recordingId: "rec.alice.named", projectId: bobProject.id, description: "Alice retry mismatch" });
    // Spoofed recording_entry targeting Bob's project -> discarded, not written.
    await alice.send("client.recording_entry", { recordingId: "rec.alice.named", projectId: bobProject.id, entry: { type: "marker", label: "spoofed" } });
    // Bob cannot stop Alice's recording even when naming Alice's project.
    await bob.send("client.stop_recording", { recordingId: "rec.alice.named", projectId: aliceProject.id });
    // Alice cannot spoof stop targeting Bob's project while her own recording is open.
    await alice.send("client.stop_recording", { recordingId: "rec.alice.named", projectId: bobProject.id });
    // Alice stops her own recording cleanly (omitted projectId).
    await alice.send("client.stop_recording", { recordingId: "rec.alice.named" });
    // (d) Omitting projectId uses Alice's authorized home project.
    await alice.send("client.start_recording", { recordingId: "rec.alice.omitted", description: "Alice omitted project start" });
    await alice.send("client.stop_recording", { recordingId: "rec.alice.omitted" });

    expect(provider).toHaveBeenCalledTimes(3);
    const aliceErrors = alice.outbound().filter((item) => item.type === "server.error").map((item) => item.payload);
    expect(aliceErrors).toEqual([
      expect.objectContaining({ code: "recording.project_context_mismatch", metadata: expect.objectContaining({ recordingId: "rec.cross-tenant" }) }),
      expect.objectContaining({ code: "recording.project_context_mismatch", metadata: expect.objectContaining({ recordingId: "rec.blank-project" }) }),
      expect.objectContaining({ code: "recording.project_context_mismatch", metadata: expect.objectContaining({ recordingId: "rec.alice.named" }) }),
      expect.objectContaining({ code: "recording.not_open_here", metadata: expect.objectContaining({ recordingId: "rec.alice.named" }) })
    ]);
    const bobErrors = bob.outbound().filter((item) => item.type === "server.error").map((item) => item.payload);
    expect(bobErrors).toEqual([
      expect.objectContaining({ code: "recording.not_open_here", metadata: expect.objectContaining({ recordingId: "rec.alice.named" }) })
    ]);
    const aliceStarts = alice.outbound().filter((item) => item.type === "server.start_recording").map((item) => item.payload);
    expect(aliceStarts).toEqual([
      expect.objectContaining({ recordingId: "rec.alice.named", projectId: aliceProject.id }),
      expect.objectContaining({ recordingId: "rec.alice.omitted", projectId: aliceProject.id })
    ]);
    expect(await automationStudio.listRecordingSessionSummaries(bobProject.id)).toHaveLength(0);
    expect((await automationStudio.listRecordingSessionSummaries(aliceProject.id)).map((item) => item.recordingId).sort()).toEqual(["rec.alice.named", "rec.alice.omitted"]);
    const storedAliceRecording = await automationStudio.getRecordingSession("rec.alice.named", aliceProject.id);
    expect(storedAliceRecording.timeline).toHaveLength(0);
    expect(storedAliceRecording.notes).toHaveLength(0);

    // Even if a provider fails to reject a mismatch and returns Alice's home project, the bridge refuses mismatching request.projectId.
    bridge.setClientRecordingContextProvider(async () => ({ ok: true, projectId: aliceProject.id }));
    await alice.send("client.start_recording", { recordingId: "rec.lax-provider", projectId: bobProject.id, description: "Lax provider mismatch" });
    const latestError = alice.outbound().filter((item) => item.type === "server.error").at(-1)?.payload;
    expect(latestError).toMatchObject({
      code: "recording.project_context_mismatch",
      metadata: expect.objectContaining({ recordingId: "rec.lax-provider" })
    });
    expect(latestError?.message).not.toContain(aliceProject.id);
    expect(await automationStudio.listRecordingSessionSummaries(bobProject.id)).toHaveLength(0);
    expect(await automationStudio.listRecordingSessionSummaries(aliceProject.id)).toHaveLength(2);
  });
});
