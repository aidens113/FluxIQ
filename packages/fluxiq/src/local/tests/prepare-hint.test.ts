// @fluxiq-test-group real-sql
// Focused tests for `server.prepare_hint` handling in `connectLocalEnvironments`:
// verifies asynchronous fire-and-forget delivery and proves throwing, rejecting, or hanging
// `prepare` callbacks never disrupt action execution or connection shutdown.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLIENT_GATEWAY_PROTOCOL_VERSION } from "@fluxiq/contracts/client-gateway";
import {
  defineEnvironment,
  environmentNodeId,
  type Environment,
  type EnvironmentPrepareHint,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FluxIQ as FluxIQRuntime } from "../../framework/index.ts";
import { connectLocalEnvironments } from "../environment-bridge.ts";
import { z } from "../index.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function createPanelEnvironment(): Environment {
  return defineEnvironment({
    id: "prep_panel",
    title: "Prep Panel",
    runtime: "prep-panel",
    attributes: {
      role: { weight: 10, showToModel: true },
      text: { weight: 20, showToModel: true }
    },
    identity: { idFrom: ["role", "text"] },
    actions: {
      tap: { description: "Tap a control.", params: z.object({ target: environmentNodeId() }) }
    },
    recording: {},
    guidance: { instructions: "Tap a control." }
  });
}

function sampleView(): EnvironmentView {
  return {
    settled: true,
    nodes: [{ ref: "r-go", attributes: { role: "button", text: "Go" }, actions: ["tap"] }]
  };
}

function sampleHint(id: string): EnvironmentPrepareHint {
  return {
    hintId: id,
    taskId: "task.demo",
    predictedAction: "prep_panel.tap",
    targetIdentityDigests: ["digest-go"],
    params: { note: "prefetch" },
    confidence: 0.91,
    matchTier: "coarse",
    expiresAtMs: Date.now() + 10_000
  };
}

async function createBridgeHarness() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-prep-hint-"));
  const runtime = new FluxIQRuntime({
    rootDir,
    domainId: "prep_panel",
    loadEnv: false,
    envFiles: [],
    modelProvidersEnabled: false,
    iam: { profile: "local" }
  });
  cleanups.push(async () => {
    await runtime.close();
    await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  const socketsBySessionId = new Map<string, { send: (raw: string) => void }>();
  const originalConnect = runtime.programs.clientGateway.connect.bind(runtime.programs.clientGateway);
  vi.spyOn(runtime.programs.clientGateway, "connect").mockImplementation((input) => {
    const session = originalConnect(input);
    if (input?.socket) socketsBySessionId.set(session.sessionId, input.socket);
    return session;
  });

  return { runtime, socketsBySessionId };
}

function sendPrepareHint(socket: { send: (raw: string) => void }, hint: EnvironmentPrepareHint): void {
  socket.send(
    JSON.stringify({
      id: `srv.prep.${hint.hintId}`,
      protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION,
      timestamp: Date.now(),
      type: "server.prepare_hint",
      payload: hint
    })
  );
}

describe("local environment bridge server.prepare_hint", () => {
  it("delivers server.prepare_hint asynchronously to initial and dynamically attached bindings", async () => {
    const { runtime, socketsBySessionId } = await createBridgeHarness();
    const env = createPanelEnvironment();
    const initialReceived: EnvironmentPrepareHint[] = [];
    const attachedReceived: EnvironmentPrepareHint[] = [];

    const connections = await connectLocalEnvironments(runtime, [
      {
        environment: env,
        clientId: "local.prep.initial",
        capture: sampleView,
        perform: () => ({ view: sampleView() }),
        prepare: (hint) => {
          initialReceived.push(hint);
        }
      }
    ]);
    cleanups.push(() => connections.close());

    const initialClient = connections.listClients()[0]!;
    const initialSocket = socketsBySessionId.get(initialClient.sessionId)!;
    const hint1 = sampleHint("hint-1");
    sendPrepareHint(initialSocket, hint1);

    // Delivered asynchronously on a microtask, never synchronously inside socket.send.
    expect(initialReceived).toEqual([]);
    await vi.waitFor(() => expect(initialReceived).toEqual([hint1]));

    const attachedClient = await connections.attachClient({
      environmentId: env.id,
      clientId: "local.prep.dynamic",
      capture: sampleView,
      perform: () => ({ view: sampleView() }),
      prepare: async (hint) => {
        attachedReceived.push(hint);
      }
    });
    const attachedSocket = socketsBySessionId.get(attachedClient.sessionId)!;
    const hint2 = sampleHint("hint-2");
    sendPrepareHint(attachedSocket, hint2);
    await vi.waitFor(() => expect(attachedReceived).toEqual([hint2]));
  });

  it("isolates throwing, rejecting, and hanging prepare callbacks so actions and close settle cleanly", async () => {
    const { runtime, socketsBySessionId } = await createBridgeHarness();
    const env = createPanelEnvironment();
    const observedErrors: Array<{ message: string; hintId: string }> = [];
    let callNumber = 0;

    const connections = await connectLocalEnvironments(runtime, [
      {
        environment: env,
        clientId: "local.prep.faulty",
        capture: sampleView,
        perform: (_action, refs) => ({ view: sampleView(), message: `tapped:${refs.target}` }),
        prepare: (hint) => {
          callNumber += 1;
          if (callNumber === 1) throw new Error(`sync boom ${hint.hintId}`);
          if (callNumber === 2) return Promise.reject(new Error(`async boom ${hint.hintId}`));
          // Third hint hangs forever to prove it is never added to `inFlight`.
          return new Promise<void>(() => undefined);
        },
        onPrepareError: (error, hint) => {
          observedErrors.push({
            message: error instanceof Error ? error.message : String(error),
            hintId: hint.hintId
          });
        }
      }
    ]);
    cleanups.push(() => connections.close());

    const client = connections.listClients()[0]!;
    const socket = socketsBySessionId.get(client.sessionId)!;

    // Dispatch synchronous throw, async rejection, and never-settling prepare hints.
    expect(() => sendPrepareHint(socket, sampleHint("hint-sync"))).not.toThrow();
    expect(() => sendPrepareHint(socket, sampleHint("hint-async"))).not.toThrow();
    expect(() => sendPrepareHint(socket, sampleHint("hint-hang"))).not.toThrow();

    await vi.waitFor(() =>
      expect(observedErrors).toEqual([
        { message: "sync boom hint-sync", hintId: "hint-sync" },
        { message: "async boom hint-async", hintId: "hint-async" }
      ])
    );

    // Real action execution through the client gateway settles without interference.
    const actionResult = await runtime.programs.clientGateway.executeAction(client.sessionId, {
      actionType: "prep_panel.tap",
      parameters: { target: "r-go" },
      lasting: false,
      timeoutMs: 5_000
    }).result;
    expect(actionResult.status).toBe("succeeded");
    expect(actionResult.message).toBe("tapped:r-go");

    // Closing settles immediately despite the hanging third `prepare` promise.
    await connections.close();
  });

  it("ignores server.prepare_hint cleanly when no prepare callback is provided", async () => {
    const { runtime, socketsBySessionId } = await createBridgeHarness();
    const env = createPanelEnvironment();

    const connections = await connectLocalEnvironments(runtime, [
      {
        environment: env,
        clientId: "local.prep.noop",
        capture: sampleView,
        perform: () => ({ view: sampleView() })
      }
    ]);
    cleanups.push(() => connections.close());

    const client = connections.listClients()[0]!;
    const socket = socketsBySessionId.get(client.sessionId)!;
    expect(() => sendPrepareHint(socket, sampleHint("hint-noop"))).not.toThrow();

    const actionResult = await runtime.programs.clientGateway.executeAction(client.sessionId, {
      actionType: "prep_panel.tap",
      parameters: { target: "r-go" },
      lasting: false,
      timeoutMs: 5_000
    }).result;
    expect(actionResult.status).toBe("succeeded");
  });
});
