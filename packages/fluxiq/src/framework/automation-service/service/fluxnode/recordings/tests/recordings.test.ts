// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../../../../../client-gateway/index.ts";
import { AutomationStudioClientGatewayBridge } from "../../../../../../runtime/recording/client-gateway/index.ts";
import { AutomationStudioService } from "../../../../service.ts";
import { createFluxNodeService, type FluxNodeCaller, type FluxNodeProjectAccess } from "../../index.ts";

const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const panel = (actorUserId: string): FluxNodeCaller => ({
  principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId, actorSessionId: `panel.${actorUserId}`
});
const pairedCaller = (actorUserId: string, gatewaySessionId: string): FluxNodeCaller => ({
  principal: "person", policy: "FluxNodeRunner", via: "paired_client", actorUserId, actorSessionId: `client-gateway:${gatewaySessionId}`
});

const cleanups: (() => Promise<void>)[] = [];
let seq = 0;

function message<TType extends ClientGatewayClientMessage["type"]>(
  type: TType,
  payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]
): ClientGatewayClientMessage {
  seq += 1;
  return { id: `msg.${seq}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: seq, payload } as ClientGatewayClientMessage;
}

async function setupWorkspace() {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "fluxnode-recordings-"));
  const service = new AutomationStudioService({ dataDir: tempDir, seedFixture: false });
  const gateway = new ClientGatewayService();
  const bridge = new AutomationStudioClientGatewayBridge({ gateway, automationStudio: service, stopDrainMs: 0 });
  const owners = new Map<string, string>();
  let failingAccess = false;
  const projectAccess: FluxNodeProjectAccess = async (who, projectId) => {
    if (failingAccess) throw new Error("policy store unavailable");
    return owners.get(projectId) === who.actorUserId;
  };
  let tick = 1000;
  const fluxNodes = createFluxNodeService({
    service,
    domainId: "kiosk",
    projectAccess,
    clientGateway: gateway,
    clientGatewayBridge: bridge,
    now: () => {
      tick += 10;
      return tick;
    }
  });
  cleanups.unshift(async () => {
    await fluxNodes.close?.();
    await gateway.close();
    await service.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  const anaProject = (await service.createProject({ name: "Ana Project", domainId: "kiosk" })).id;
  const anaSecond = (await service.createProject({ name: "Ana Second", domainId: "kiosk" })).id;
  const boProject = (await service.createProject({ name: "Bo Project", domainId: "kiosk" })).id;
  owners.set(anaProject, "user.ana").set(anaSecond, "user.ana").set(boProject, "user.bo");

  async function pair(userId: string, clientId: string, domainId = "kiosk") {
    const connected = gateway.connect();
    await gateway.receive(connected.sessionId, message("client.hello", {
      clientId, clientType: "custom", name: clientId, metadata: { domainId }
    }));
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === connected.sessionId && !item.consumedAt)!;
    const approved = await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: userId });
    return { sessionId: approved!.sessionId, clientId, trustedClientId: approved!.trustedClientId! };
  }

  return {
    service, gateway, bridge, fluxNodes, owners,
    anaProject, anaSecond, boProject,
    setFailingAccess: (value: boolean) => { failingAccess = value; },
    pair
  };
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("FluxNode remote recording lifecycle", () => {
  it("runs full start, describe, stop, list and delete lifecycle for authorized callers and owner", async () => {
    const w = await setupWorkspace();
    const anaClient = await w.pair("user.ana", "client.ana.1");
    const ana = panel("user.ana");

    const started = await w.fluxNodes.startRecording(ana, {
      description: "  Capture checkout steps  ",
      home: { projectId: w.anaProject },
      clientId: anaClient.clientId,
      domainId: "kiosk"
    });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.refusal.message);
    expect(started.value).toMatchObject({
      projectId: w.anaProject,
      description: "Capture checkout steps",
      status: "recording",
      domainId: "kiosk",
      clientId: anaClient.clientId,
      sessionId: anaClient.sessionId
    });
    expect(w.gateway.outbound(anaClient.sessionId).some((sent) => sent.type === "server.start_recording")).toBe(true);

    // Cannot start a second recording on the same active session.
    expect(await w.fluxNodes.startRecording(ana, {
      description: "Overlap attempt",
      home: { projectId: w.anaProject },
      sessionId: anaClient.sessionId
    })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });

    const stopped = await w.fluxNodes.stopRecording(ana, { recordingId: started.value.recordingId });
    expect(stopped.ok).toBe(true);
    if (!stopped.ok) throw new Error(stopped.refusal.message);
    expect(stopped.value).toMatchObject({
      recordingId: started.value.recordingId,
      projectId: w.anaProject,
      status: "completed"
    });
    expect(typeof stopped.value.endedAt).toBe("number");

    // Describe updates name, description and archive state even when home is omitted.
    const described = await w.fluxNodes.describeRecording(ana, started.value.recordingId, {
      name: "Checkout Flow",
      description: "Updated checkout demonstration",
      archived: true
    });
    expect(described).toMatchObject({
      ok: true,
      value: {
        recordingId: started.value.recordingId,
        projectId: w.anaProject,
        name: "Checkout Flow",
        description: "Updated checkout demonstration",
        archived: true
      }
    });

    // Paired client defaults to its own session when sessionId/clientId are omitted.
    const anaPaired = pairedCaller("user.ana", anaClient.sessionId);
    const second = await w.fluxNodes.startRecording(anaPaired, {
      description: "Second paired recording",
      home: { projectId: w.anaSecond }
    });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(second.refusal.message);
    expect((await w.fluxNodes.stopRecording(anaPaired, {})).ok).toBe(true);

    // List across all projects Ana may use returns newest first with pagination.
    const page1 = await w.fluxNodes.listRecordings(ana, { limit: 1, offset: 0 });
    expect(page1).toMatchObject({ ok: true, value: { total: 2, limit: 1, offset: 0 } });
    if (!page1.ok) throw new Error(page1.refusal.message);
    expect(page1.value.recordings.map((r) => r.recordingId)).toEqual([second.value.recordingId]);

    const page2 = await w.fluxNodes.listRecordings(ana, { limit: 1, offset: 1 });
    expect(page2).toMatchObject({ ok: true, value: { total: 2, limit: 1, offset: 1 } });
    if (!page2.ok) throw new Error(page2.refusal.message);
    expect(page2.value.recordings.map((r) => r.recordingId)).toEqual([started.value.recordingId]);

    // Owner in open mode can start unhomed (defaults to recordingHome) and see all workspace recordings.
    const ownerClient = await w.pair("user.owner", "client.owner.1");
    const ownerStarted = await w.fluxNodes.startRecording(OWNER, {
      description: "Owner local recording",
      sessionId: ownerClient.sessionId
    });
    expect(ownerStarted.ok).toBe(true);
    if (!ownerStarted.ok) throw new Error(ownerStarted.refusal.message);
    expect(ownerStarted.value.projectId).toBe(await w.fluxNodes.recordingHome!());
    expect((await w.fluxNodes.stopRecording(OWNER, { sessionId: ownerClient.sessionId })).ok).toBe(true);
    const allOwner = await w.fluxNodes.listRecordings(OWNER, { limit: 50, offset: 0 });
    expect(allOwner.ok && allOwner.value.total).toBe(3);

    // Delete recordings removes only the requested recordings.
    const deleted = await w.fluxNodes.deleteRecordings(ana, { recordingIds: [started.value.recordingId] });
    expect(deleted).toEqual({
      ok: true,
      value: { deletedRecordingIds: [started.value.recordingId], deletedProposalIds: [] }
    });
    const remaining = await w.fluxNodes.listRecordings(ana, { limit: 50, offset: 0 });
    expect(remaining.ok && remaining.value.recordings.map((r) => r.recordingId)).toEqual([second.value.recordingId]);
  });

  it("enforces fail-closed project and client/session isolation between members", async () => {
    const w = await setupWorkspace();
    const anaClient = await w.pair("user.ana", "client.ana");
    const boClient = await w.pair("user.bo", "client.bo");
    const ana = panel("user.ana");
    const bo = panel("user.bo");

    // Bo starts and completes a recording in his own project.
    const boRec = await w.fluxNodes.startRecording(bo, {
      description: "Bo private recording",
      home: { projectId: w.boProject },
      sessionId: boClient.sessionId
    });
    expect(boRec.ok).toBe(true);
    if (!boRec.ok) throw new Error(boRec.refusal.message);

    // Ana cannot stop Bo's recording (by sessionId, clientId, or recordingId).
    expect(await w.fluxNodes.stopRecording(ana, { sessionId: boClient.sessionId })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await w.fluxNodes.stopRecording(ana, { clientId: boClient.clientId })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await w.fluxNodes.stopRecording(ana, { recordingId: boRec.value.recordingId })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });

    // Ana cannot start a recording on Bo's client, or in Bo's project, or without a project when her session has none.
    expect(await w.fluxNodes.startRecording(ana, { description: "Hijack session", home: { projectId: w.anaProject }, sessionId: boClient.sessionId })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await w.fluxNodes.startRecording(ana, { description: "Hijack client", home: { projectId: w.anaProject }, clientId: boClient.clientId })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await w.fluxNodes.startRecording(ana, { description: "Foreign project", home: { projectId: w.boProject }, sessionId: anaClient.sessionId })).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: "No project you may use has the id given as home." } });
    expect(await w.fluxNodes.startRecording(ana, { description: "Unhomed person start", sessionId: anaClient.sessionId })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });

    // Bo stops his own recording.
    expect((await w.fluxNodes.stopRecording(bo, { sessionId: boClient.sessionId })).ok).toBe(true);

    // Ana starts her own recording.
    const anaRec = await w.fluxNodes.startRecording(ana, {
      description: "Ana recording",
      home: { projectId: w.anaProject },
      sessionId: anaClient.sessionId
    });
    expect(anaRec.ok).toBe(true);
    if (!anaRec.ok) throw new Error(anaRec.refusal.message);
    expect((await w.fluxNodes.stopRecording(ana, { sessionId: anaClient.sessionId })).ok).toBe(true);

    // listRecordings never leaks Bo's recording when home is omitted or when naming Bo's project.
    const anaListed = await w.fluxNodes.listRecordings(ana, { limit: 50, offset: 0 });
    expect(anaListed.ok && anaListed.value.recordings.map((r) => r.recordingId)).toEqual([anaRec.value.recordingId]);
    expect(await w.fluxNodes.listRecordings(ana, { home: w.boProject, limit: 50, offset: 0 })).toEqual({
      ok: false,
      refusal: { code: "invalid_request", message: "No project you may use has the id given as home." }
    });

    // describeRecording refuses Bo's recording with or without Ana's home, and leaves it untouched.
    expect(await w.fluxNodes.describeRecording(ana, boRec.value.recordingId, { name: "Stolen" })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await w.fluxNodes.describeRecording(ana, boRec.value.recordingId, { name: "Stolen", home: { projectId: w.anaProject } })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect((await w.service.getRecordingSession(boRec.value.recordingId, w.boProject)).metadata?.name).toBeUndefined();

    // deleteRecordings refuses Bo's home and never deletes Bo's recording even when passed under Ana's home or omitted home.
    expect(await w.fluxNodes.deleteRecordings(ana, { recordingIds: [boRec.value.recordingId], home: { projectId: w.boProject } })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(await w.fluxNodes.deleteRecordings(ana, { recordingIds: [boRec.value.recordingId], home: { projectId: w.anaProject } })).toEqual({
      ok: true,
      value: { deletedRecordingIds: [], deletedProposalIds: [] }
    });
    expect(await w.fluxNodes.deleteRecordings(ana, { recordingIds: [boRec.value.recordingId] })).toEqual({
      ok: true,
      value: { deletedRecordingIds: [], deletedProposalIds: [] }
    });
    expect((await w.service.getRecordingSession(boRec.value.recordingId, w.boProject)).recordingId).toBe(boRec.value.recordingId);

    // Revoking Ana's client trust blocks start/stop immediately.
    await w.gateway.revokeTrustedClient(anaClient.trustedClientId, "revoked");
    expect(await w.fluxNodes.startRecording(ana, {
      description: "After revoke",
      home: { projectId: w.anaProject },
      sessionId: anaClient.sessionId
    })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });

    // Failing projectAccess fails closed with internal rather than leaking or allowing.
    w.setFailingAccess(true);
    expect(await w.fluxNodes.listRecordings(ana, { limit: 50, offset: 0 })).toMatchObject({ ok: false, refusal: { code: "internal" } });
  });

  it("refuses ambiguity when multiple client sessions are connected and refuses losing access mid-recording before stop", async () => {
    const w = await setupWorkspace();
    const first = await w.pair("user.ana", "client.ana.a");
    const second = await w.pair("user.ana", "client.ana.b");
    const ana = panel("user.ana");

    // Multiple ready sessions without sessionId/clientId -> refused instead of guessing.
    expect(await w.fluxNodes.startRecording(ana, {
      description: "Ambiguous start",
      home: { projectId: w.anaProject }
    })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });

    // Start on first, then revoke Ana's project ownership before stop -> stop fails closed and leaves recording open.
    const started = await w.fluxNodes.startRecording(ana, {
      description: "Lost access mid-flight",
      home: { projectId: w.anaProject },
      sessionId: first.sessionId
    });
    expect(started.ok).toBe(true);
    if (!started.ok) throw new Error(started.refusal.message);

    w.owners.set(w.anaProject, "user.bo");
    expect(await w.fluxNodes.stopRecording(ana, { sessionId: first.sessionId })).toMatchObject({
      ok: false,
      refusal: { code: "invalid_request", message: "No project you may use has the id given as home." }
    });
    expect((await w.service.getRecordingSession(started.value.recordingId, w.anaProject)).endedAt).toBeUndefined();

    // Also verify scoped sessions cannot be targeted even by owner.
    const scoped = w.gateway.attachScopedSession({
      scopeId: "offline.trial.1",
      socket: { send: () => undefined, close: () => undefined },
      hello: { clientId: "scoped.browser", clientType: "custom", name: "Scoped" }
    });
    expect(await w.fluxNodes.startRecording(OWNER, {
      description: "Scoped attempt",
      sessionId: scoped.sessionId
    })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect(second.clientId).toBe("client.ana.b");
  });
});
