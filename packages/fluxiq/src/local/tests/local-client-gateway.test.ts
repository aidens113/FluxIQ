// @fluxiq-test-group real-sql
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { shownId } from "../../framework/tests/kiosk-fluxnode-lane.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../../runtime/llm/index.ts";
import { openRawWebSocket, type RawWebSocketClient } from "../../server/tests/raw-websocket-client.ts";
import { createLocalFluxIQ, defineEnvironment, defineFluxNode, environmentNodeId, z } from "../index.ts";

vi.setConfig({ testTimeout: 180_000 });

const CHROME_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const OTHER_CHROME_ORIGIN = "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba";
const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-local-cgw-"));
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

async function openSocket(gatewayUrl: string, origin: string | undefined): Promise<RawWebSocketClient> {
  const url = new URL(gatewayUrl);
  const socket = connect(Number(url.port), url.hostname);
  const client = await openRawWebSocket({
    socket,
    hostHeader: url.host,
    path: url.pathname,
    ...(origin === undefined ? {} : { origin })
  });
  cleanups.push(async () => {
    client.destroy();
    socket.destroy();
  });
  return client;
}

function createRemoteWebEnvironment(): Environment {
  return defineEnvironment({
    id: "web-automation",
    title: "Web Automation",
    runtime: "web-automation",
    attributes: {
      role: { weight: 12, compare: "loose", showToModel: true, modelFormat: "value" },
      selector: { weight: 28, showToModel: true, modelFormat: "quoted" }
    },
    identity: { idFrom: ["role", "selector"] },
    actions: {
      click: {
        description: "Click a page element",
        params: z.object({ target: environmentNodeId() }),
        lasting: "change"
      }
    },
    recording: {
      "dom.clicked": (event) => {
        const node = event.payload?.node;
        return node && typeof node === "object" && !Array.isArray(node)
          ? { action: "click", params: { target: node as unknown as EnvironmentView["nodes"][number] } }
          : null;
      }
    },
    guidance: { instructions: "Click the submit control." },
    words: { view: "page", node: "element" }
  });
}

function scriptedProvider(script: ReadonlyArray<(request: AutomationStudioLlmTaskRequest) => JsonObject>): AutomationStudioLlmProvider {
  let index = 0;
  return {
    metadata: { provider: "test", model: "local-cgw-script" },
    async runTask(request) {
      const step = script[index];
      index += 1;
      if (!step) throw new Error(`Unexpected LLM call at step ${index}`);
      return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision: step(request) }, usage: USAGE };
    }
  };
}

describe("fluxiq/local opt-in clientGateway", () => {
  it("keeps createLocalFluxIQ() unchanged with clientGateway === undefined when omitted", async () => {
    const dataDir = await makeTempDir();
    const local = await createLocalFluxIQ({ dataDir });
    cleanups.push(() => local.close());

    expect(local.clientGateway).toBeUndefined();
    expect("clientGateway" in local).toBe(false);
    expect(local.listClients()).toEqual([]);
  });

  it("enrols a remote WS host, runs recording + remote Flow action + coreApi routes alongside attachClient()", async () => {
    const dataDir = await makeTempDir();
    const webEnv = createRemoteWebEnvironment();
    const inProcessPerformed: string[] = [];
    const inProcessView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "local-btn", attributes: { role: "button", selector: "#local" }, actions: ["click"] }]
    };

    const provider = scriptedProvider([
      () => ({ kind: "tool_call", callId: "c1", toolId: "core.set_result_processing", input: { process: null, why: "Action-only web click." } }),
      (req) => ({
        kind: "tool_call",
        callId: "c2",
        toolId: "core.run_node",
        input: { node: "web-automation.click", parameters: { target: shownId(req, "#submit") }, consequences: ["modify_existing"] }
      }),
      () => ({ kind: "complete", result: { answer: "Submitted.", summary: "Submitted." } })
    ]);

    const local = await createLocalFluxIQ({
      dataDir,
      model: { provider },
      environments: [webEnv],
      clientGateway: { allowedOrigins: [CHROME_ORIGIN] }
    });
    cleanups.push(() => local.close());

    // Coexist with an in-process attachClient() session on the same FluxIQ instance.
    const inProcessClient = await local.attachClient({
      environmentId: webEnv.id,
      clientId: "in-process-browser",
      capture: () => inProcessView,
      perform: (action) => {
        inProcessPerformed.push(action);
        return { status: "succeeded", view: inProcessView };
      }
    });

    expect(local.clientGateway).toBeDefined();
    const gateway = local.clientGateway!;
    expect(gateway.gatewayUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/client$/u);
    expect(gateway.coreApiUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);

    // /api/fluxnode/v1/* stays strictly on the internal loopback listener, never coreApiUrl.
    const fluxNodeProbe = await fetch(`${gateway.coreApiUrl}/api/fluxnode/v1/runs`);
    expect(fluxNodeProbe.status).toBe(404);

    // Mint one-time host enrolment ticket and connect real WebSocket client.
    const enrolled = await gateway.issueHostEnrolment({
      hostId: "container-browser-1",
      domainId: "web-automation",
      profile: "named"
    });
    expect(enrolled.ticket.startsWith("fxet_")).toBe(true);
    expect(enrolled.expiresAt).toBeGreaterThan(Date.now());

    const wsClient = await openSocket(gateway.gatewayUrl, CHROME_ORIGIN);
    expect(wsClient.status).toBe(101);
    wsClient.sendJson("client.hello", {
      clientId: "ext.browser-1",
      clientType: "extension",
      name: "Container Browser 1",
      enrolmentTicket: enrolled.ticket,
      capabilities: [{ id: "web-automation.actions", kind: "action", actionTypes: ["web-automation.click"], metadata: { domainId: "web-automation" } }],
      metadata: { domainId: "web-automation" }
    });

    const ready = await wsClient.nextMessage("server.session_ready");
    const sessionId = String(ready.payload.sessionId);
    const token = String(ready.payload.token);
    expect(token).not.toBe("");

    // Send initial remote view so EnvironmentViewStore sees the remote browser screen.
    const initialWebView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "el-submit", attributes: { role: "button", selector: "#submit" }, actions: ["click"] }]
    };
    wsClient.sendJson("client.state_update", {
      state: { view: initialWebView as unknown as JsonObject },
      metadata: { domainId: "web-automation", inputId: "web-automation.view" }
    });

    // Ticket is strictly single-use.
    const replayClient = await openSocket(gateway.gatewayUrl, CHROME_ORIGIN);
    expect(replayClient.status).toBe(101);
    replayClient.sendJson("client.hello", {
      clientId: "ext.replay",
      clientType: "extension",
      enrolmentTicket: enrolled.ticket,
      metadata: { domainId: "web-automation" }
    });
    const replayError = await replayClient.nextMessage("server.error");
    expect(replayError.payload.code).toBe("enrolment.used");
    expect((await replayClient.closed).code).toBe(1000);

    // listConnectedClients() sees the remote WS session; listClients() still tracks in-process clients.
    const connected = await gateway.listConnectedClients();
    expect(connected.some((s) => s.sessionId === sessionId && s.managedHostId === "container-browser-1")).toBe(true);
    expect(local.listClients().map((c) => c.sessionId)).toEqual([inProcessClient.sessionId]);

    // Idle managed host holds no run/recording authority yet.
    const idleSnap = await fetch(`${gateway.coreApiUrl}/api/client-gateway/snapshot`, { headers: { authorization: `Bearer ${token}` } });
    expect(idleSnap.status).toBe(403);

    // Remote recording lifecycle: startRecording -> coreApi routes -> client.recording_event -> describe -> stopRecording.
    const startedRec = await local.startRecording({ sessionId, description: "Capture login submit" });
    expect(startedRec.status).toBe("recording");
    const serverStartRec = await wsClient.nextMessage("server.start_recording");
    expect(serverStartRec.payload.recordingId).toBe(startedRec.recordingId);
    const projectId = String(startedRec.projectId ?? serverStartRec.payload.projectId);

    const activeSnap = await fetch(`${gateway.coreApiUrl}/api/client-gateway/snapshot`, { headers: { authorization: `Bearer ${token}` } });
    expect(activeSnap.status).toBe(200);
    const policyRes = await fetch(`${gateway.coreApiUrl}/api/programs/automation-studio/get-recording-capture-policy`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({})
    });
    expect(policyRes.status).toBe(200);

    const pngBytes = Buffer.from("fake-png-frame");
    const digest = createHash("sha256").update(pngBytes).digest("hex");
    const statePut = await fetch(`${gateway.coreApiUrl}/api/programs/automation-studio/state-assets/${encodeURIComponent(projectId)}/${digest}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "image/png" },
      body: pngBytes
    });
    expect(statePut.status).toBe(201);
    const tracePut = await fetch(`${gateway.coreApiUrl}/api/client-gateway/trace-artifacts/${digest}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "image/png" },
      body: pngBytes
    });
    expect(tracePut.status).toBe(200);

    wsClient.sendJson("client.recording_event", {
      recordingId: startedRec.recordingId,
      domainId: "web-automation",
      eventType: "dom.clicked",
      payload: { node: { ref: "el-submit", attributes: { role: "button", selector: "#submit" } } }
    });

    const described = await local.describeRecording(startedRec.recordingId, { name: "Web Submit", description: "Updated login capture" });
    expect(described.name).toBe("Web Submit");
    expect(described.description).toBe("Updated login capture");

    const stoppedRec = await local.stopRecording({ sessionId, recordingId: startedRec.recordingId });
    const serverStopRec = await wsClient.nextMessage("server.stop_recording");
    expect(serverStopRec.payload.recordingId).toBe(startedRec.recordingId);
    expect(stoppedRec.status).toBe("completed");
    expect(stoppedRec.eventCount).toBeGreaterThanOrEqual(1);

    // Authority ends immediately after stopRecording.
    const postStopSnap = await fetch(`${gateway.coreApiUrl}/api/client-gateway/snapshot`, { headers: { authorization: `Bearer ${token}` } });
    expect(postStopSnap.status).toBe(403);

    // Run a Flow against the remote WS session -> server.execute_action -> client.action_result -> achieved.
    const webNode = defineFluxNode({
      name: "web.submit-form",
      runtime: "web-automation",
      start: "https://example.test/login",
      goal: "Click #submit in the remote browser.",
      scope: { acts: ["change"] },
      options: { judge: "off" }
    });
    const runPromise = local.run(webNode, {}, { context: { clientSessionId: sessionId } });
    const execCmd = await Promise.race([
      wsClient.nextMessage("server.execute_action"),
      runPromise.then((early) => {
        throw new Error(`local.run ended before sending server.execute_action: ${JSON.stringify(early)}`);
      })
    ]);
    expect(execCmd.payload.actionType).toBe("web-automation.click");
    const afterView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "el-done", attributes: { role: "status", selector: "#submitted" }, actions: [] }]
    };
    wsClient.sendJson("client.state_update", {
      state: { view: afterView as unknown as JsonObject },
      metadata: { domainId: "web-automation", inputId: "web-automation.view" }
    });
    wsClient.sendJson("client.action_result", {
      commandId: String(execCmd.payload.commandId),
      status: "succeeded",
      payload: { view: afterView as unknown as JsonObject }
    });

    const runResult = await runPromise;
    expect(runResult.status).toBe("achieved");
    expect(inProcessPerformed).toEqual([]);

    // Clean shutdown closes WS and HTTP listeners and persists SQLite data across reopen.
    await local.close();
    await expect(fetch(`${gateway.coreApiUrl}/api/client-gateway/snapshot`)).rejects.toThrow();

    const reopened = await createLocalFluxIQ({ dataDir });
    cleanups.push(() => reopened.close());
    expect(reopened.clientGateway).toBeUndefined();
    const persisted = await reopened.listRecordings({});
    expect(persisted.recordings.some((r) => r.recordingId === startedRec.recordingId && r.name === "Web Submit" && r.status === "completed")).toBe(true);
  });

  it("enforces allowedOrigins, refuses unsafe public binds without opt-in, and revokes managed hosts cleanly", async () => {
    const dataDir = await makeTempDir();

    await expect(createLocalFluxIQ({ dataDir, clientGateway: { host: "0.0.0.0", allowedOrigins: [CHROME_ORIGIN] } })).rejects.toThrow(/allowPublicBind/u);
    await expect(createLocalFluxIQ({ dataDir, clientGateway: { host: "0.0.0.0", allowPublicBind: true } })).rejects.toThrow(/allowlist/u);
    await expect(createLocalFluxIQ({ dataDir, clientGateway: { allowedOrigins: ["chrome-extension://*"] } })).rejects.toThrow(/allowedOrigins/u);
    await expect(createLocalFluxIQ({ dataDir, clientGateway: { allowedOrigins: [] } })).rejects.toThrow(/at least one valid origin/u);

    const publicBind = await createLocalFluxIQ({
      dataDir,
      clientGateway: { host: "0.0.0.0", allowPublicBind: true, allowedOrigins: [CHROME_ORIGIN] }
    });
    cleanups.push(() => publicBind.close());
    expect(publicBind.clientGateway?.gatewayUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/client$/u);
    expect((await openSocket(publicBind.clientGateway!.gatewayUrl, "https://evil.example")).status).toBe(403);
    expect((await openSocket(publicBind.clientGateway!.gatewayUrl, CHROME_ORIGIN)).status).toBe(101);
    await publicBind.close();

    const local = await createLocalFluxIQ({
      dataDir,
      clientGateway: { allowedOrigins: [CHROME_ORIGIN] }
    });
    cleanups.push(() => local.close());
    const gateway = local.clientGateway!;

    // Reject disallowed HTTPS origin and non-matching chrome-extension origin cleanly with HTTP 403.
    const evilWs = await openSocket(gateway.gatewayUrl, "https://evil.example");
    expect(evilWs.status).toBe(403);
    const otherExtWs = await openSocket(gateway.gatewayUrl, OTHER_CHROME_ORIGIN);
    expect(otherExtWs.status).toBe(403);

    // Works standalone (with zero environments configured) for enrolment, remote recording entry, and host revocation.
    const { ticket } = await gateway.issueHostEnrolment({ hostId: "host-revoke", domainId: "web-automation", profile: "named" });
    const allowedWs = await openSocket(gateway.gatewayUrl, CHROME_ORIGIN);
    expect(allowedWs.status).toBe(101);
    allowedWs.sendJson("client.hello", {
      clientId: "ext.revoke",
      clientType: "extension",
      enrolmentTicket: ticket,
      metadata: { domainId: "web-automation" }
    });
    const ready = await allowedWs.nextMessage("server.session_ready");
    const sessionId = String(ready.payload.sessionId);
    const token = String(ready.payload.token);

    const started = await local.startRecording({ sessionId, description: "Standalone remote recording" });
    await allowedWs.nextMessage("server.start_recording");
    allowedWs.sendJson("client.recording_entry", {
      recordingId: started.recordingId,
      entry: { type: "action", actionType: "web.dom.click", target: { selector: "#ok" }, parameters: {} }
    });
    const stopped = await local.stopRecording({ sessionId, recordingId: started.recordingId });
    await allowedWs.nextMessage("server.stop_recording");
    expect(stopped.status).toBe("completed");
    expect(stopped.eventCount).toBeGreaterThanOrEqual(1);

    expect(await gateway.revokeManagedHost("host-revoke", "operator revoked")).toBe(1);
    await allowedWs.closed;
    expect(await gateway.revokeManagedHost("host-revoke")).toBe(0);
    expect((await gateway.listConnectedClients()).some((s) => s.managedHostId === "host-revoke")).toBe(false);

    const revokedSnap = await fetch(`${gateway.coreApiUrl}/api/client-gateway/snapshot`, { headers: { authorization: `Bearer ${token}` } });
    expect(revokedSnap.status).toBe(401);

    await local.close();
    await expect(gateway.listConnectedClients()).rejects.toThrow(/closed/u);
  });
});
