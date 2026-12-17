// Unit tests for Node `FluxIQ.local()`, missing-`fluxiq` errors, environment re-exports, and browser-safe client entry.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import * as browserEntry from "../../client.ts";
import { SdkError } from "../../errors/index.ts";
import * as sdkEntry from "../../index.ts";
import { FluxIQ } from "../index.ts";
import { createLocalConnection } from "../local-client.ts";
import type { LocalFluxIQ, LocalFluxIQOptions } from "../local-types.ts";

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("FluxIQ.local and environment re-exports", () => {
  it("re-exports defineEnvironment and environmentNodeId from both @fluxiq/sdk and @fluxiq/sdk/client", () => {
    expect(sdkEntry.defineEnvironment).toBe(browserEntry.defineEnvironment);
    expect(sdkEntry.environmentNodeId).toBe(browserEntry.environmentNodeId);

    const defined = browserEntry.defineEnvironment({
      id: "unit_env",
      title: "Unit Env",
      runtime: "unit-env",
      attributes: {
        role: { weight: 10 },
        text: { weight: 20 }
      },
      identity: { idFrom: ["role", "text"] },
      actions: {
        press: {
          description: "Press a control.",
          params: browserEntry.z.object({ target: browserEntry.environmentNodeId() })
        }
      },
      guidance: { instructions: "Press controls." }
    });
    expect(defined.id).toBe("unit_env");
    expect(defined.runtime).toBe("unit-env");
  });

  it("exposes FluxIQ.local on the Node entry only, leaving the browser client untouched", () => {
    expect(typeof FluxIQ.local).toBe("function");
    expect("local" in browserEntry.FluxIQ).toBe(false);
  });

  it("keeps packages/sdk/src/client.ts free of Node-only imports", () => {
    const clientSource = fs.readFileSync(path.join(SRC_ROOT, "client.ts"), "utf8");
    expect(clientSource).not.toMatch(/["']node:|["']\.\/node\//u);
    expect(clientSource).not.toMatch(/["']fluxiq(?:\/|["'])/u);
  });

  it("throws SdkError('connection') when fluxiq is not installed", async () => {
    const missing = Object.assign(new Error("Cannot find package 'fluxiq' imported from '/app/index.js'"), {
      code: "ERR_MODULE_NOT_FOUND"
    });
    const error = await createLocalConnection(undefined, async () => {
      throw missing;
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).code).toBe("connection");
    expect((error as SdkError).message).toContain("fluxiq");
  });

  it("throws SdkError('connection') if fluxiq/local lacks createLocalFluxIQ", async () => {
    const error = await createLocalConnection(undefined, async () => ({})).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SdkError);
    expect((error as SdkError).code).toBe("connection");
  });

  it("forwards options to createLocalFluxIQ and preserves non-install errors", async () => {
    const options: LocalFluxIQOptions = { dataDir: "/tmp/local-sdk-unit" };
    const fakeLocal = { dataDir: "/tmp/local-sdk-unit" } as unknown as LocalFluxIQ;
    const createLocalFluxIQ = vi.fn(async () => fakeLocal);

    const resolved = await createLocalConnection(options, async () => ({ createLocalFluxIQ }));
    expect(createLocalFluxIQ).toHaveBeenCalledWith(options);
    expect(resolved).toBe(fakeLocal);

    const startupFailure = new Error("invalid model configuration");
    await expect(
      createLocalConnection(options, async () => ({
        createLocalFluxIQ: async () => {
          throw startupFailure;
        }
      }))
    ).rejects.toBe(startupFailure);
  });

  it("supports definition-only environments, lazy apiKey callbacks, and multi-client/setModel handle methods", async () => {
    const env = sdkEntry.defineEnvironment({
      id: "multi_env",
      title: "Multi Env",
      runtime: "multi-env",
      attributes: { role: { weight: 10 }, text: { weight: 20 } },
      identity: { idFrom: ["role", "text"] },
      actions: {
        tap: { description: "Tap", params: sdkEntry.z.object({ target: sdkEntry.environmentNodeId() }) }
      },
      guidance: { instructions: "Tap." }
    });
    const options: LocalFluxIQOptions = {
      environments: [env],
      model: { provider: "anthropic", apiKey: async () => "sk-ant-lazy" }
    };
    const fakeLocal = {
      dataDir: "/tmp/local-multi",
      attachClient: vi.fn(async () => ({ environmentId: "multi_env", clientId: "c1", sessionId: "s1" })),
      detachClient: vi.fn(async () => {}),
      listClients: vi.fn(() => []),
      setModel: vi.fn()
    } as unknown as LocalFluxIQ;
    const createLocalFluxIQ = vi.fn(async () => fakeLocal);

    const resolved = await createLocalConnection(options, async () => ({ createLocalFluxIQ }));
    expect(createLocalFluxIQ).toHaveBeenCalledWith(options);
    expect(await resolved.attachClient({
      environmentId: "multi_env",
      clientId: "c1",
      capture: () => ({ settled: true, nodes: [] }),
      perform: () => ({})
    })).toEqual({ environmentId: "multi_env", clientId: "c1", sessionId: "s1" });
    resolved.setModel(undefined);
    expect(fakeLocal.setModel).toHaveBeenCalledWith(undefined);
  });

  it("forwards optional clientGateway options and exposes the clientGateway handle type cleanly", async () => {
    const gatewayHandle = {
      gatewayUrl: "ws://127.0.0.1:4100/client",
      coreApiUrl: "http://127.0.0.1:4101",
      issueHostEnrolment: vi.fn(async () => ({ ticket: "fxet_123", expiresAt: 999_999 })),
      revokeManagedHost: vi.fn(async () => 1),
      listConnectedClients: vi.fn(async () => [])
    };
    const customFetch = vi.fn() as unknown as typeof fetch;
    const options: LocalFluxIQOptions = {
      model: { provider: "anthropic", apiKey: "sk-ant-lazy", fetchImpl: customFetch },
      clientGateway: {
        host: "127.0.0.1",
        port: 0,
        httpHost: "127.0.0.1",
        httpPort: 0,
        allowedOrigins: ["chrome-extension://abcdefghijklmnopabcdefghijklmnop"],
        allowPublicBind: false
      }
    };
    const fakeLocal = {
      dataDir: "fluxiq-local-cgw",
      clientGateway: gatewayHandle,
      attachClient: vi.fn(),
      detachClient: vi.fn(),
      listClients: vi.fn(() => []),
      setModel: vi.fn()
    } as unknown as LocalFluxIQ;
    const createLocalFluxIQ = vi.fn(async () => fakeLocal);

    const resolved = await createLocalConnection(options, async () => ({ createLocalFluxIQ }));
    expect(createLocalFluxIQ).toHaveBeenCalledWith(options);
    expect(resolved.clientGateway?.gatewayUrl).toBe("ws://127.0.0.1:4100/client");
    expect(resolved.clientGateway?.coreApiUrl).toBe("http://127.0.0.1:4101");
    expect(await resolved.clientGateway?.issueHostEnrolment({ hostId: "h1", domainId: "web-automation", profile: "named" })).toEqual({
      ticket: "fxet_123",
      expiresAt: 999_999
    });
    expect(await resolved.clientGateway?.revokeManagedHost("h1")).toBe(1);
    expect(await resolved.clientGateway?.listConnectedClients()).toEqual([]);
  });
});
